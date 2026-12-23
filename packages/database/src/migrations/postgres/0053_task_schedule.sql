ALTER TABLE "task" ADD COLUMN "recurrence_frequency" text;
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "recurrence_interval" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "recurrence_until" bigint;
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "escalation_minutes" integer;
--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "parent_task_id" text;
--> statement-breakpoint
CREATE INDEX "task_parent_idx" ON "task" USING btree ("parent_task_id");
