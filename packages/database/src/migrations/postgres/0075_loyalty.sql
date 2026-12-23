CREATE TABLE "loyalty_account" (
	"contact_id" text PRIMARY KEY NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "loyalty_program" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"earn_rules" jsonb NOT NULL,
	"expiry" jsonb NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "loyalty_program_version_check" CHECK (version > 0),
	CONSTRAINT "loyalty_program_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_program_version_uq" ON "loyalty_program" USING btree ("version");--> statement-breakpoint
CREATE TABLE "loyalty_reward" (
	"id" text PRIMARY KEY NOT NULL,
	"program_id" text NOT NULL,
	"cost" bigint NOT NULL,
	"benefit" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "loyalty_reward_cost_check" CHECK (cost > 0),
	CONSTRAINT "loyalty_reward_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "loyalty_reward_program_idx" ON "loyalty_reward" USING btree ("program_id");--> statement-breakpoint
CREATE TABLE "loyalty_points" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"program_id" text NOT NULL,
	"change" bigint NOT NULL,
	"kind" text NOT NULL,
	"source_key" text NOT NULL,
	"expires_at" bigint,
	"reverses_id" text,
	"reward_id" text,
	"reason" text,
	"at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "loyalty_points_change_check" CHECK (change <> 0),
	CONSTRAINT "loyalty_points_kind_check" CHECK (kind in ('earn', 'redeem', 'reverse', 'adjust'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_points_source_key_uq" ON "loyalty_points" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "loyalty_points_contact_idx" ON "loyalty_points" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "loyalty_points_program_idx" ON "loyalty_points" USING btree ("program_id");--> statement-breakpoint
CREATE TABLE "loyalty_points_consumption" (
	"id" text PRIMARY KEY NOT NULL,
	"redeem_entry_id" text NOT NULL,
	"earn_entry_id" text NOT NULL,
	"points" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "loyalty_consumption_points_check" CHECK (points > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_points_consumption_pair_uq" ON "loyalty_points_consumption" USING btree ("redeem_entry_id","earn_entry_id");--> statement-breakpoint
CREATE INDEX "loyalty_points_consumption_earn_idx" ON "loyalty_points_consumption" USING btree ("earn_entry_id");--> statement-breakpoint
ALTER TABLE "loyalty_account" ADD CONSTRAINT "loyalty_account_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_reward" ADD CONSTRAINT "loyalty_reward_program_id_loyalty_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."loyalty_program"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_points" ADD CONSTRAINT "loyalty_points_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_points" ADD CONSTRAINT "loyalty_points_program_id_loyalty_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."loyalty_program"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_points" ADD CONSTRAINT "loyalty_points_reverses_id_loyalty_points_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."loyalty_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_points" ADD CONSTRAINT "loyalty_points_reward_id_loyalty_reward_id_fk" FOREIGN KEY ("reward_id") REFERENCES "public"."loyalty_reward"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_points_consumption" ADD CONSTRAINT "loyalty_consumption_redeem_entry_fk" FOREIGN KEY ("redeem_entry_id") REFERENCES "public"."loyalty_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_points_consumption" ADD CONSTRAINT "loyalty_consumption_earn_entry_fk" FOREIGN KEY ("earn_entry_id") REFERENCES "public"."loyalty_points"("id") ON DELETE no action ON UPDATE no action;
