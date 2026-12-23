ALTER TABLE `department` ADD `contact` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `department` ADD `updated_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `department` ADD `revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `location` ADD `contact` text DEFAULT '{}' NOT NULL;