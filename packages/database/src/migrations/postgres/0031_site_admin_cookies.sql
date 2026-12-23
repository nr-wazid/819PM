CREATE TABLE "site_cookie_category" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"default_enabled" boolean DEFAULT false NOT NULL,
	"purpose" text,
	"channel" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "site_cookie_category_version_check" CHECK (version > 0)
);
--> statement-breakpoint
ALTER TABLE "site_legal_page" ADD COLUMN "title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_legal_page" ADD COLUMN "body" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_script" ADD COLUMN "origin" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "site_script" ADD COLUMN "consent_category" text DEFAULT 'analytics' NOT NULL;
--> statement-breakpoint
INSERT INTO "site_cookie_category" ("key", "name", "description", "required", "default_enabled", "purpose", "channel", "version", "updated_at") VALUES ('necessary', 'Necessary', 'Required for sign-in, security and core site operation.', true, true, NULL, NULL, 1, 0) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "site_cookie_category" ("key", "name", "description", "required", "default_enabled", "purpose", "channel", "version", "updated_at") VALUES ('analytics', 'Analytics', 'Optional measurement of visits and aggregate usage.', false, false, 'analytics', 'web', 1, 0) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "site_cookie_category" ("key", "name", "description", "required", "default_enabled", "purpose", "channel", "version", "updated_at") VALUES ('marketing', 'Marketing', 'Optional campaign and advertising measurement.', false, false, 'marketing_email', 'email', 1, 0) ON CONFLICT ("key") DO NOTHING;
