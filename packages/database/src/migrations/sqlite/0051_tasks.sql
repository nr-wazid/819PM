CREATE TABLE `task` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`assignee_user_id` text NOT NULL,
	`target` text NOT NULL,
	`due_at` integer,
	`priority` integer DEFAULT 3 NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`source_key` text NOT NULL,
	`reminder_generation` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`assignee_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "task_state_check" CHECK(state in ('open', 'in_progress', 'done', 'cancelled')),
	CONSTRAINT "task_priority_check" CHECK(priority between 1 and 5),
	CONSTRAINT "task_reminder_generation_check" CHECK(reminder_generation > 0),
	CONSTRAINT "task_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_source_key_uq` ON `task` (`source_key`);--> statement-breakpoint
CREATE INDEX `task_assignee_state_due_idx` ON `task` (`assignee_user_id`,`state`,`due_at`);--> statement-breakpoint
CREATE INDEX `task_target_idx` ON `task` (`target`);--> statement-breakpoint
CREATE TABLE `task_change` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`seq` integer NOT NULL,
	`actor_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`change` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "task_change_seq_check" CHECK(seq > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_change_task_seq_uq` ON `task_change` (`task_id`,`seq`);--> statement-breakpoint
CREATE INDEX `task_change_task_created_idx` ON `task_change` (`task_id`,`created_at`);
