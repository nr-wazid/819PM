CREATE TABLE "privacy_field_mask" (
	"resource_type" text NOT NULL,
	"field_key" text NOT NULL,
	"required_ability" text NOT NULL,
	"mode" text DEFAULT 'omit' NOT NULL,
	"masked" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_field_mask_pk" PRIMARY KEY("resource_type","field_key"),
	CONSTRAINT "privacy_field_mask_mode_check" CHECK (mode in ('omit', 'redact')),
	CONSTRAINT "privacy_field_mask_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "service_identity" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"abilities" jsonb NOT NULL,
	"scope_key" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"expires_at" bigint,
	"created_at" bigint NOT NULL,
	"rotated_at" bigint,
	"revoked_at" bigint,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_identity_state_check" CHECK (state in ('active', 'revoked')),
	CONSTRAINT "service_identity_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "service_identity_name_uq" ON "service_identity" USING btree ("name");
--> statement-breakpoint
CREATE UNIQUE INDEX "service_identity_token_hash_uq" ON "service_identity" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX "service_identity_state_idx" ON "service_identity" USING btree ("state");
--> statement-breakpoint
ALTER TABLE "data_request" ADD COLUMN "verified_via" text;
--> statement-breakpoint
ALTER TABLE "data_request" ADD COLUMN "verified_at" bigint;
--> statement-breakpoint
ALTER TABLE "data_request" ADD COLUMN "requested_at" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "data_request" ADD COLUMN "updated_at" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "data_request" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
CREATE TABLE "privacy_export" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"subject" text NOT NULL,
	"scope_key" text NOT NULL,
	"contributors" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"digest" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"revoked_at" bigint,
	"access_count" integer DEFAULT 0 NOT NULL,
	"last_accessed_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_export_access_count_check" CHECK (access_count >= 0),
	CONSTRAINT "privacy_export_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_export_token_hash_uq" ON "privacy_export" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX "privacy_export_request_idx" ON "privacy_export" USING btree ("request_id");
--> statement-breakpoint
CREATE INDEX "privacy_export_expires_idx" ON "privacy_export" USING btree ("expires_at");
--> statement-breakpoint
ALTER TABLE "privacy_export" ADD CONSTRAINT "privacy_export_request_id_data_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."data_request"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "privacy_hold" (
	"id" text PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"data_class" text NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_by_user_id" text,
	"created_at" bigint NOT NULL,
	"released_by_user_id" text,
	"released_at" bigint,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_hold_state_check" CHECK (state in ('active', 'released')),
	CONSTRAINT "privacy_hold_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "privacy_hold_subject_state_idx" ON "privacy_hold" USING btree ("subject","state");
--> statement-breakpoint
CREATE TABLE "privacy_retention_rule" (
	"data_class" text PRIMARY KEY NOT NULL,
	"retention_days" integer NOT NULL,
	"action" text DEFAULT 'delete' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_retention_rule_days_check" CHECK (retention_days >= 0),
	CONSTRAINT "privacy_retention_rule_action_check" CHECK (action in ('delete', 'anonymize')),
	CONSTRAINT "privacy_retention_rule_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "privacy_erasure_event" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"subject" text NOT NULL,
	"data_class" text NOT NULL,
	"action" text NOT NULL,
	"affected" integer DEFAULT 0 NOT NULL,
	"hold_reason" text,
	"at" bigint NOT NULL,
	"trace" text NOT NULL,
	CONSTRAINT "privacy_erasure_event_action_check" CHECK (action in ('erased', 'anonymized', 'retained', 'replayed')),
	CONSTRAINT "privacy_erasure_event_affected_check" CHECK (affected >= 0)
);
--> statement-breakpoint
CREATE INDEX "privacy_erasure_event_request_idx" ON "privacy_erasure_event" USING btree ("request_id");
--> statement-breakpoint
CREATE INDEX "privacy_erasure_event_subject_idx" ON "privacy_erasure_event" USING btree ("subject");
