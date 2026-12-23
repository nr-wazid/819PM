CREATE TABLE "portal_link" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"verified_at" bigint NOT NULL,
	"revoked_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "portal_link_verified_check" CHECK (verified_at >= 0),
	CONSTRAINT "portal_link_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "portal_link_user_contact_uq" ON "portal_link" USING btree ("user_id","contact_id");--> statement-breakpoint
CREATE INDEX "portal_link_contact_active_idx" ON "portal_link" USING btree ("contact_id","revoked_at");
--> statement-breakpoint
CREATE TABLE "portal_access_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"resource_key" text NOT NULL,
	"actions" jsonb NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"revoked_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "portal_access_grant_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "portal_access_grant_token_uq" ON "portal_access_grant" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "portal_access_grant_subject_state_idx" ON "portal_access_grant" USING btree ("subject","used_at","revoked_at");--> statement-breakpoint
ALTER TABLE "portal_link" ADD CONSTRAINT "portal_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_link" ADD CONSTRAINT "portal_link_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;
