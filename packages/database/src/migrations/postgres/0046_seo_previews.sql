CREATE TABLE "seo_preview_provider" (
	"key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"state" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"updated_by_user_id" text,
	CONSTRAINT "seo_preview_provider_kind_check" CHECK (kind in ('search', 'social')),
	CONSTRAINT "seo_preview_provider_state_check" CHECK (state in ('connected', 'revoked')),
	CONSTRAINT "seo_preview_provider_revision_check" CHECK (revision > 0)
);
