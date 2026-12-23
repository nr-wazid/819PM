CREATE TABLE "site_diagnostic_finding" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"release_id" text NOT NULL,
	"category" text NOT NULL,
	"rule" text NOT NULL,
	"severity" text NOT NULL,
	"subject" text NOT NULL,
	"node_id" text,
	"message" text NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "site_diagnostic_finding_category_check" CHECK (category in ('contrast', 'alt_text', 'focus', 'performance')),
	CONSTRAINT "site_diagnostic_finding_severity_check" CHECK (severity in ('info', 'warning', 'error'))
);
--> statement-breakpoint
CREATE TABLE "site_diagnostic_run" (
	"id" text PRIMARY KEY NOT NULL,
	"release_id" text NOT NULL,
	"generation" integer NOT NULL,
	"summary" jsonb NOT NULL,
	"created_by_user_id" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_manual_check" (
	"release_id" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text,
	"updated_at" bigint NOT NULL,
	"updated_by_user_id" text,
	CONSTRAINT "site_manual_check_release_id_key_pk" PRIMARY KEY("release_id","key"),
	CONSTRAINT "site_manual_check_status_check" CHECK (status in ('pending', 'passed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "site_diagnostic_finding" ADD CONSTRAINT "site_diagnostic_finding_run_id_site_diagnostic_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."site_diagnostic_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_diagnostic_finding" ADD CONSTRAINT "site_diagnostic_finding_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_diagnostic_run" ADD CONSTRAINT "site_diagnostic_run_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_manual_check" ADD CONSTRAINT "site_manual_check_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_diagnostic_finding_run_idx" ON "site_diagnostic_finding" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "site_diagnostic_finding_release_category_idx" ON "site_diagnostic_finding" USING btree ("release_id","category");--> statement-breakpoint
CREATE INDEX "site_diagnostic_run_release_created_idx" ON "site_diagnostic_run" USING btree ("release_id","created_at");