CREATE TABLE "local_path" (
	"id" text PRIMARY KEY NOT NULL,
	"locale" text NOT NULL,
	"path" text NOT NULL,
	"subject_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "locale_config" (
	"tag" text PRIMARY KEY NOT NULL,
	"fallback" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "locale_config_revision_check" CHECK (revision > 0),
	CONSTRAINT "locale_config_fallback_check" CHECK (fallback IS NULL OR fallback <> tag)
);
--> statement-breakpoint
CREATE TABLE "translation" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_key" text NOT NULL,
	"locale" text NOT NULL,
	"field_key" text NOT NULL,
	"source_version" integer NOT NULL,
	"value" jsonb NOT NULL,
	"state" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "translation_state_check" CHECK (state in ('draft', 'approved', 'stale')),
	CONSTRAINT "translation_source_version_check" CHECK (source_version > 0),
	CONSTRAINT "translation_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "translation_source" (
	"subject_key" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"fields" jsonb NOT NULL,
	"required_fields" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "translation_source_version_check" CHECK (version > 0),
	CONSTRAINT "translation_source_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "local_path_locale_path_uq" ON "local_path" USING btree ("locale","path");--> statement-breakpoint
CREATE UNIQUE INDEX "translation_subject_locale_field_uq" ON "translation" USING btree ("subject_key","locale","field_key");
--> statement-breakpoint
INSERT INTO "locale_config" ("tag", "fallback", "enabled", "is_default", "created_at", "updated_at", "revision") VALUES ('en', NULL, true, true, 0, 0, 1) ON CONFLICT ("tag") DO NOTHING;
