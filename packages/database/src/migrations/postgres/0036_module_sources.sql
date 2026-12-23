ALTER TABLE "manifest" ADD COLUMN "source" text DEFAULT 'builtin' NOT NULL;--> statement-breakpoint
ALTER TABLE "manifest" ADD COLUMN "extension_key" text;--> statement-breakpoint
ALTER TABLE "manifest" ADD CONSTRAINT "module_manifest_source_check" CHECK (source in ('builtin', 'third-party'));--> statement-breakpoint
ALTER TABLE "manifest" ADD CONSTRAINT "module_manifest_extension_check" CHECK ((source = 'builtin' and extension_key is null) or (source = 'third-party' and extension_key is not null));