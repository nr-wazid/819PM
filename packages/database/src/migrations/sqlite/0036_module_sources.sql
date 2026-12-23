PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_manifest` (
	`key` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`requires` text DEFAULT '[]' NOT NULL,
	`provides` text DEFAULT '{}' NOT NULL,
	`config_schema` text DEFAULT '{}' NOT NULL,
	`source` text DEFAULT 'builtin' NOT NULL,
	`extension_key` text,
	CONSTRAINT "module_manifest_source_check" CHECK(source in ('builtin', 'third-party')),
	CONSTRAINT "module_manifest_extension_check" CHECK((source = 'builtin' and extension_key is null) or (source = 'third-party' and extension_key is not null))
);
--> statement-breakpoint
INSERT INTO `__new_manifest`("key", "version", "requires", "provides", "config_schema", "source", "extension_key") SELECT "key", "version", "requires", "provides", "config_schema", 'builtin', NULL FROM `manifest`;--> statement-breakpoint
DROP TABLE `manifest`;--> statement-breakpoint
ALTER TABLE `__new_manifest` RENAME TO `manifest`;--> statement-breakpoint
PRAGMA defer_foreign_keys=OFF;