CREATE TABLE "api_credential" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"expires_at" bigint,
	"created_at" bigint NOT NULL,
	"rotated_at" bigint,
	"revoked_at" bigint,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "api_credential_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "api_credential_state_check" CHECK (state in ('active', 'revoked')),
	CONSTRAINT "api_credential_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "outbound_subscription" (
	"id" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"url" text NOT NULL,
	"event_types" jsonb NOT NULL,
	"secret_ref" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "outbound_subscription_connection_id_unique" UNIQUE("connection_id"),
	CONSTRAINT "outbound_subscription_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "outbound_subscription_secret" (
	"id" text PRIMARY KEY NOT NULL,
	"ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"tag" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "outbound_subscription" ADD CONSTRAINT "outbound_subscription_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_credential_state_idx" ON "api_credential" USING btree ("state");--> statement-breakpoint
CREATE INDEX "outbound_subscription_enabled_idx" ON "outbound_subscription" USING btree ("enabled");