CREATE TABLE `order_assignment` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`reason` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `service_order`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_assignment_order_idx` ON `order_assignment` (`order_id`);--> statement-breakpoint
CREATE TABLE `order_follow_up` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`source_key` text NOT NULL,
	`title` text NOT NULL,
	`assignee_user_id` text NOT NULL,
	`due_at` integer,
	`priority` integer DEFAULT 3 NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`task_id` text,
	`reason` text,
	`created_by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `service_order`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assignee_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "order_follow_up_priority_check" CHECK(priority between 1 and 5),
	CONSTRAINT "order_follow_up_state_check" CHECK(state in ('open', 'done', 'cancelled')),
	CONSTRAINT "order_follow_up_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_follow_up_source_key_uq` ON `order_follow_up` (`source_key`);--> statement-breakpoint
CREATE INDEX `order_follow_up_order_state_idx` ON `order_follow_up` (`order_id`,`state`);
