CREATE TABLE "setup" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"preset_key" text,
	"preset_number" integer,
	"step" text DEFAULT 'identity' NOT NULL,
	"completed" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "setup_singleton_check" CHECK (singleton = true),
	CONSTRAINT "setup_version_check" CHECK (version > 0),
	CONSTRAINT "setup_preset_number_check" CHECK (preset_number IS NULL OR preset_number > 0)
);
--> statement-breakpoint
CREATE TABLE "setup_check" (
	"key" text PRIMARY KEY NOT NULL,
	"observed" bigint NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"target" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "setup_check_status_check" CHECK (status in ('passed', 'blocked', 'warning'))
);
--> statement-breakpoint
INSERT INTO "setup" ("singleton", "preset_key", "preset_number", "step", "completed", "version", "updated_at") VALUES (true, NULL, NULL, 'identity', '{}'::jsonb, 1, 0) ON CONFLICT ("singleton") DO NOTHING;
