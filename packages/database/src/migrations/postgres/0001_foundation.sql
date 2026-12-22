CREATE TABLE "job" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"due_at" bigint NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"lease_until" bigint,
	"fence" integer DEFAULT 0 NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"payload" jsonb NOT NULL,
	"trace" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "job_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "job_state_check" CHECK (state in ('pending', 'leased', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "job_fence_check" CHECK (fence >= 0),
	CONSTRAINT "job_attempt_check" CHECK (attempt >= 0),
	CONSTRAINT "job_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "job_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"number" integer NOT NULL,
	"started_at" bigint NOT NULL,
	"ended_at" bigint,
	"result" text NOT NULL,
	CONSTRAINT "job_attempt_number_check" CHECK (number > 0)
);
--> statement-breakpoint
CREATE TABLE "policy_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"role_id" text NOT NULL,
	"scope_key" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_head" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "policy_head_singleton_check" CHECK (singleton = true),
	CONSTRAINT "policy_head_revision_check" CHECK (revision >= 0)
);
--> statement-breakpoint
CREATE TABLE "policy_role" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "policy_role_name_unique" UNIQUE("name"),
	CONSTRAINT "policy_role_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "policy_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"role_id" text NOT NULL,
	"ability" text NOT NULL,
	"scope" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "policy_rule_scope_check" CHECK (scope in ('installation', 'branch', 'self'))
);
--> statement-breakpoint
CREATE TABLE "probe" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"observed_at" bigint NOT NULL,
	"latency_ms" integer NOT NULL,
	"state" text NOT NULL,
	"detail_code" text NOT NULL,
	CONSTRAINT "probe_state_check" CHECK (state in ('ok', 'degraded', 'failed')),
	CONSTRAINT "probe_latency_check" CHECK (latency_ms >= 0)
);
--> statement-breakpoint
ALTER TABLE "job_attempt" ADD CONSTRAINT "job_attempt_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_grant" ADD CONSTRAINT "policy_grant_role_id_policy_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."policy_role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_rule" ADD CONSTRAINT "policy_rule_role_id_policy_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."policy_role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_state_due_idx" ON "job" USING btree ("state","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "job_attempt_job_number_uq" ON "job_attempt" USING btree ("job_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "policy_grant_user_role_scope_uq" ON "policy_grant" USING btree ("user_id","role_id","scope_key");--> statement-breakpoint
CREATE UNIQUE INDEX "policy_rule_role_ability_scope_uq" ON "policy_rule" USING btree ("role_id","ability","scope");--> statement-breakpoint
CREATE INDEX "probe_key_observed_at_idx" ON "probe" USING btree ("key","observed_at");