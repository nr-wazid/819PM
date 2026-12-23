ALTER TABLE `quote` ADD COLUMN `created_by_user_id` text;
--> statement-breakpoint
CREATE TABLE `service_order` (
	`id` text PRIMARY KEY NOT NULL,
	`source_key` text NOT NULL,
	`contact_id` text NOT NULL,
	`assigned_user_id` text NOT NULL,
	`agreement` text NOT NULL,
	`state` text DEFAULT 'planned' NOT NULL,
	`checklist_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_id`) REFERENCES `document_checklist`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "service_order_state_check" CHECK(state in ('planned', 'active', 'waiting', 'completed', 'cancelled')),
	CONSTRAINT "service_order_version_check" CHECK(version > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_order_source_key_uq` ON `service_order` (`source_key`);--> statement-breakpoint
CREATE INDEX `service_order_contact_idx` ON `service_order` (`contact_id`);--> statement-breakpoint
CREATE INDEX `service_order_assigned_state_idx` ON `service_order` (`assigned_user_id`,`state`);--> statement-breakpoint
CREATE TABLE `service_order_milestone` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`due_at` integer,
	`customer_visible` integer DEFAULT true NOT NULL,
	`required` integer DEFAULT true NOT NULL,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `service_order`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "service_order_milestone_position_check" CHECK(position >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_order_milestone_order_position_uq` ON `service_order_milestone` (`order_id`,`position`);--> statement-breakpoint
CREATE INDEX `service_order_milestone_order_idx` ON `service_order_milestone` (`order_id`);--> statement-breakpoint
CREATE TABLE `order_progress_fact` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`seq` integer NOT NULL,
	`summary` text NOT NULL,
	`public` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `service_order`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "order_progress_fact_seq_check" CHECK(seq > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_progress_fact_order_seq_uq` ON `order_progress_fact` (`order_id`,`seq`);--> statement-breakpoint
CREATE INDEX `order_progress_fact_order_idx` ON `order_progress_fact` (`order_id`);--> statement-breakpoint
CREATE TABLE `order_history` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`from_state` text,
	`to_state` text,
	`reason` text DEFAULT '' NOT NULL,
	`actor_user_id` text NOT NULL,
	`change` text DEFAULT '{}' NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `service_order`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "order_history_seq_check" CHECK(seq > 0),
	CONSTRAINT "order_history_kind_check" CHECK(kind in ('created', 'transitioned', 'reopened', 'milestone_completed', 'progress_added'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_history_order_seq_uq` ON `order_history` (`order_id`,`seq`);--> statement-breakpoint
CREATE INDEX `order_history_order_idx` ON `order_history` (`order_id`);
