CREATE TABLE "help_article" (
	"key" text NOT NULL,
	"locale" text NOT NULL,
	"release_range" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"surface" text DEFAULT 'any' NOT NULL,
	"error_code" text,
	"requires_modules" jsonb NOT NULL,
	"requires_abilities" jsonb NOT NULL,
	"actions" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "help_article_key_locale_release_range_pk" PRIMARY KEY("key","locale","release_range")
);
--> statement-breakpoint
CREATE TABLE "help_progress" (
	"user_id" text NOT NULL,
	"guide_key" text NOT NULL,
	"step" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "help_progress_user_id_guide_key_pk" PRIMARY KEY("user_id","guide_key")
);
--> statement-breakpoint
CREATE TABLE "help_walkthrough" (
	"key" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"steps" jsonb NOT NULL,
	"requires" jsonb NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
INSERT INTO "help_article" ("key", "locale", "release_range", "title", "body", "surface", "error_code", "requires_modules", "requires_abilities", "actions", "created_at") VALUES ('publish-preview-blocked', 'en', '*', 'Fix a broken page reference', 'A draft page points to a missing localized path, layout or asset. Check the reported page key, fix its path in Localization, then run the preview check again from Setup or Website releases. Your unsaved Studio draft stays intact while help is open.', 'publish', 'path_unresolved', '["website"]', '["site.publish"]', '[{"label": "Open website releases", "href": "/admin/site", "ability": "site.publish", "moduleKey": "website"}, {"label": "Open localization", "href": "/admin/localization", "ability": "locales.edit", "moduleKey": null}]', 0) ON CONFLICT ("key","locale","release_range") DO NOTHING;
--> statement-breakpoint
INSERT INTO "help_article" ("key", "locale", "release_range", "title", "body", "surface", "error_code", "requires_modules", "requires_abilities", "actions", "created_at") VALUES ('publish-generic', 'en', '*', 'Publishing checklist', 'Release Studio draft revisions before publishing a website release. Run the preview check to confirm localized paths, layouts and assets resolve. Local help remains available without external network access.', 'publish', NULL, '[]', '[]', '[{"label": "Open website releases", "href": "/admin/site", "ability": "site.publish", "moduleKey": "website"}]', 0) ON CONFLICT ("key","locale","release_range") DO NOTHING;
--> statement-breakpoint
INSERT INTO "help_article" ("key", "locale", "release_range", "title", "body", "surface", "error_code", "requires_modules", "requires_abilities", "actions", "created_at") VALUES ('future-only', 'en', '>=2.0.0', 'Future publishing notes', 'This article only applies to future platform versions.', 'publish', NULL, '[]', '[]', '[]', 0) ON CONFLICT ("key","locale","release_range") DO NOTHING;
--> statement-breakpoint
INSERT INTO "help_article" ("key", "locale", "release_range", "title", "body", "surface", "error_code", "requires_modules", "requires_abilities", "actions", "created_at") VALUES ('modules-disabled', 'en', '*', 'Module is disabled', 'Enable the module in Modules when it is needed again; retained configuration stays available. Review local documentation for safe fallback.', 'modules', 'module_disabled', '[]', '[]', '[{"label": "Open modules", "href": "/admin/modules", "ability": "modules.configure", "moduleKey": null}]', 0) ON CONFLICT ("key","locale","release_range") DO NOTHING;
--> statement-breakpoint
INSERT INTO "help_walkthrough" ("key", "title", "steps", "requires", "created_at") VALUES ('fix-publish-check', 'Fix a failed publishing check', '[{"id": "review-blocker", "title": "Review the broken reference", "instruction": "Open the failed preview or publishing check, note the source page and return to the Studio draft without discarding edits.", "verify": "acknowledge", "action": {"label": "Return to Studio draft", "href": "/admin/studio", "ability": "studio.edit", "moduleKey": "website"}}, {"id": "rerun-preview", "title": "Re-run preview", "instruction": "After fixing the page reference or localized path, run the preview check so the blocker clears.", "verify": "setup_preview_passed", "action": {"label": "Open setup readiness", "href": "/admin/setup", "ability": "setup.manage", "moduleKey": null}}, {"id": "publish-release", "title": "Publish the release", "instruction": "Release the Studio revision and publish the website release, then verify the live page.", "verify": "live_release_active", "action": {"label": "Open website releases", "href": "/admin/site", "ability": "site.publish", "moduleKey": "website"}}]', '{"modules": ["website"], "abilities": ["help.read"]}', 0) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "help_walkthrough" ("key", "title", "steps", "requires", "created_at") VALUES ('local-help-tour', 'Use local help without a network', '[{"id": "read-article", "title": "Read the local article", "instruction": "Open the matching local help article and confirm the fix guidance matches the failure context.", "verify": "acknowledge", "action": null}, {"id": "check-progress", "title": "Resume from saved progress", "instruction": "Advance or explicitly skip a step and confirm progress can be resumed from the help panel.", "verify": "acknowledge", "action": {"label": "Open help center", "href": "/admin/help", "ability": "help.read", "moduleKey": null}}, {"id": "finish-tour", "title": "Finish the local guide", "instruction": "Finish the local guide; it performs no business action and grants no access.", "verify": "acknowledge", "action": null}]', '{"modules": [], "abilities": ["help.read"]}', 0) ON CONFLICT ("key") DO NOTHING;
