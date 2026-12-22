CREATE TABLE "scope_record" (
	"id" text PRIMARY KEY NOT NULL,
	"business_key" text NOT NULL,
	"location_key" text,
	"owner_user_id" text,
	"assigned_user_id" text,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "scope_record_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "policy_rule" DROP CONSTRAINT "policy_rule_scope_check";--> statement-breakpoint
ALTER TABLE "scope_record" ADD CONSTRAINT "scope_record_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scope_record" ADD CONSTRAINT "scope_record_assigned_user_id_user_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scope_record_business_location_idx" ON "scope_record" USING btree ("business_key","location_key");--> statement-breakpoint
CREATE INDEX "scope_record_owner_idx" ON "scope_record" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "scope_record_assigned_idx" ON "scope_record" USING btree ("assigned_user_id");--> statement-breakpoint
ALTER TABLE "policy_rule" ADD CONSTRAINT "policy_rule_scope_check" CHECK (scope in ('installation', 'business', 'location', 'branch', 'assigned', 'self'));