CREATE TABLE "site_error" (
	"status" integer PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"layout_key" text DEFAULT 'default' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_error_status_check" CHECK (status in (401, 403, 404, 500)),
	CONSTRAINT "site_error_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "site_page" DROP CONSTRAINT "site_page_access_check";--> statement-breakpoint
ALTER TABLE "site_page" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "site_page" ADD CONSTRAINT "site_page_access_check" CHECK (access in ('public', 'protected', 'password'));