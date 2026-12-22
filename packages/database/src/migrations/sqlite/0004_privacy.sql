CREATE TABLE `consent` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`channel` text NOT NULL,
	`purpose` text NOT NULL,
	`version` integer NOT NULL,
	`choice` text NOT NULL,
	`source` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT "consent_choice_check" CHECK(choice in ('granted', 'denied'))
);
--> statement-breakpoint
CREATE INDEX `consent_subject_purpose_channel_at_idx` ON `consent` (`subject`,`purpose`,`channel`,`at`);--> statement-breakpoint
CREATE TABLE `data_request` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`kind` text NOT NULL,
	`due` integer NOT NULL,
	`state` text NOT NULL,
	`hold_reason` text
);
--> statement-breakpoint
CREATE TABLE `preference` (
	`subject` text NOT NULL,
	`purpose` text NOT NULL,
	`channel` text NOT NULL,
	`decision_id` text NOT NULL,
	PRIMARY KEY(`subject`, `purpose`, `channel`),
	FOREIGN KEY (`decision_id`) REFERENCES `consent`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `privacy_policy` (
	`purpose` text NOT NULL,
	`version` integer NOT NULL,
	`text_ref` text NOT NULL,
	PRIMARY KEY(`purpose`, `version`)
);
--> statement-breakpoint
INSERT OR IGNORE INTO `privacy_policy` (`purpose`, `version`, `text_ref`) VALUES ('analytics', 1, 'privacy-policy:analytics:v1');
--> statement-breakpoint
INSERT OR IGNORE INTO `privacy_policy` (`purpose`, `version`, `text_ref`) VALUES ('marketing_email', 1, 'privacy-policy:marketing-email:v1');
--> statement-breakpoint
INSERT OR IGNORE INTO `privacy_policy` (`purpose`, `version`, `text_ref`) VALUES ('appointment_updates', 1, 'privacy-policy:appointment-updates:v1');
