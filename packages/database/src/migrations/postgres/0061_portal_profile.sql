CREATE TABLE "portal_profile_correction" (
	"id" text PRIMARY KEY NOT NULL,
	"link_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"user_id" text NOT NULL,
	"changes" jsonb NOT NULL,
	"token_hash" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"expires_at" bigint NOT NULL,
	"verified_at" bigint,
	"applied_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "portal_profile_correction_state_check" CHECK (state in ('pending', 'applied', 'expired', 'cancelled')),
	CONSTRAINT "portal_profile_correction_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "portal_profile_correction_token_uq" ON "portal_profile_correction" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "portal_profile_correction_link_state_idx" ON "portal_profile_correction" USING btree ("link_id","state");--> statement-breakpoint
CREATE INDEX "portal_profile_correction_user_state_idx" ON "portal_profile_correction" USING btree ("user_id","state");--> statement-breakpoint
ALTER TABLE "portal_profile_correction" ADD CONSTRAINT "portal_profile_correction_link_id_portal_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."portal_link"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_profile_correction" ADD CONSTRAINT "portal_profile_correction_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_profile_correction" ADD CONSTRAINT "portal_profile_correction_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
