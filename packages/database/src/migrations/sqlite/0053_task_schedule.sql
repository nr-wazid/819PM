ALTER TABLE `task` ADD `recurrence_frequency` text;
--> statement-breakpoint
ALTER TABLE `task` ADD `recurrence_interval` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `task` ADD `recurrence_until` integer;
--> statement-breakpoint
ALTER TABLE `task` ADD `escalation_minutes` integer;
--> statement-breakpoint
ALTER TABLE `task` ADD `parent_task_id` text;
--> statement-breakpoint
CREATE INDEX `task_parent_idx` ON `task` (`parent_task_id`);
