CREATE TABLE `activation` (
	`key` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,
	`generation` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`key`) REFERENCES `manifest`(`key`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "activation_state_check" CHECK(state in ('inactive', 'active', 'failed')),
	CONSTRAINT "activation_generation_check" CHECK(generation > 0),
	CONSTRAINT "activation_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `manifest` (
	`key` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`requires` text DEFAULT '[]' NOT NULL,
	`provides` text DEFAULT '{}' NOT NULL,
	`config_schema` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transition` (
	`key` text NOT NULL,
	`generation` integer NOT NULL,
	`stage` text NOT NULL,
	`at` integer NOT NULL,
	`detail` text DEFAULT '{}' NOT NULL,
	PRIMARY KEY(`key`, `generation`, `stage`)
);
--> statement-breakpoint
INSERT OR IGNORE INTO `manifest` (`key`, `version`, `requires`, `provides`, `config_schema`) VALUES ('core', '1.0.0', '[]', '{"routes":["/live","/ready","/api/v1/version"],"core":true}', '{}');
--> statement-breakpoint
INSERT OR IGNORE INTO `manifest` (`key`, `version`, `requires`, `provides`, `config_schema`) VALUES ('identity', '1.0.0', '[{"key":"core","version":"1.0.0"}]', '{"routes":["/api/auth","/api/v1/setup","/api/v1/installation"]}', '{}');
--> statement-breakpoint
INSERT OR IGNORE INTO `manifest` (`key`, `version`, `requires`, `provides`, `config_schema`) VALUES ('authorization', '1.0.0', '[{"key":"identity","version":"1.0.0"}]', '{"routes":["/api/v1/roles","/api/v1/roles/:roleId/preview","/api/v1/roles/:roleId/grants","/api/v1/policy/authorize"]}', '{}');
--> statement-breakpoint
INSERT OR IGNORE INTO `manifest` (`key`, `version`, `requires`, `provides`, `config_schema`) VALUES ('security', '1.0.0', '[{"key":"authorization","version":"1.0.0"}]', '{"routes":["/api/v1/audit"]}', '{}');
--> statement-breakpoint
INSERT OR IGNORE INTO `manifest` (`key`, `version`, `requires`, `provides`, `config_schema`) VALUES ('exports', '1.0.0', '[{"key":"authorization","version":"1.0.0"}]', '{"routes":["/api/v1/exports"]}', '{"type":"object","properties":{"format":{"type":"string"}}}');
--> statement-breakpoint
INSERT OR IGNORE INTO `activation` (`key`, `state`, `config`, `generation`, `updated_at`, `revision`) VALUES ('core', 'active', '{}', 1, 0, 1);
--> statement-breakpoint
INSERT OR IGNORE INTO `activation` (`key`, `state`, `config`, `generation`, `updated_at`, `revision`) VALUES ('identity', 'active', '{}', 1, 0, 1);
--> statement-breakpoint
INSERT OR IGNORE INTO `activation` (`key`, `state`, `config`, `generation`, `updated_at`, `revision`) VALUES ('authorization', 'active', '{}', 1, 0, 1);
--> statement-breakpoint
INSERT OR IGNORE INTO `activation` (`key`, `state`, `config`, `generation`, `updated_at`, `revision`) VALUES ('security', 'active', '{}', 1, 0, 1);
--> statement-breakpoint
INSERT OR IGNORE INTO `activation` (`key`, `state`, `config`, `generation`, `updated_at`, `revision`) VALUES ('exports', 'inactive', '{"format":"json"}', 1, 0, 1);
