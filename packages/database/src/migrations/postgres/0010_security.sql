CREATE TABLE "login_throttle" (
	"key" text PRIMARY KEY NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"window_started_at" bigint NOT NULL,
	"locked_until" bigint,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "login_throttle_failures_check" CHECK (failures >= 0)
);
--> statement-breakpoint
CREATE TABLE "security_alert" (
	"id" text PRIMARY KEY NOT NULL,
	"rule" text NOT NULL,
	"fingerprint" text NOT NULL,
	"severity" text NOT NULL,
	"state" text NOT NULL,
	"first_at" bigint NOT NULL,
	"last_at" bigint NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"acknowledged_at" bigint,
	"acknowledged_by" text,
	"acknowledgement_reason" text,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "security_alert_fingerprint_unique" UNIQUE("fingerprint"),
	CONSTRAINT "security_alert_severity_check" CHECK (severity in ('info', 'warning', 'critical')),
	CONSTRAINT "security_alert_state_check" CHECK (state in ('open', 'acknowledged')),
	CONSTRAINT "security_alert_occurrences_check" CHECK (occurrences > 0),
	CONSTRAINT "security_alert_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "session_warning" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"alert_id" text,
	"created_at" bigint NOT NULL,
	"acknowledged_at" bigint
);
--> statement-breakpoint
ALTER TABLE "session_warning" ADD CONSTRAINT "session_warning_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_warning" ADD CONSTRAINT "session_warning_alert_id_security_alert_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."security_alert"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_alert_state_last_at_idx" ON "security_alert" USING btree ("state","last_at");--> statement-breakpoint
CREATE INDEX "security_alert_rule_idx" ON "security_alert" USING btree ("rule");--> statement-breakpoint
CREATE INDEX "session_warning_user_created_idx" ON "session_warning" USING btree ("user_id","created_at");