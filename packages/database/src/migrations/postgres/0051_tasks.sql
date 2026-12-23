CREATE TABLE "task" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"assignee_user_id" text NOT NULL,
	"target" text NOT NULL,
	"due_at" bigint,
	"priority" integer DEFAULT 3 NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"source_key" text NOT NULL,
	"reminder_generation" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "task_state_check" CHECK (state in ('open', 'in_progress', 'done', 'cancelled')),
	CONSTRAINT "task_priority_check" CHECK (priority between 1 and 5),
	CONSTRAINT "task_reminder_generation_check" CHECK (reminder_generation > 0),
	CONSTRAINT "task_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "task_source_key_uq" ON "task" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "task_assignee_state_due_idx" ON "task" USING btree ("assignee_user_id","state","due_at");--> statement-breakpoint
CREATE INDEX "task_target_idx" ON "task" USING btree ("target");--> statement-breakpoint
CREATE TABLE "task_change" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"seq" integer NOT NULL,
	"actor_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"change" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "task_change_seq_check" CHECK (seq > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "task_change_task_seq_uq" ON "task_change" USING btree ("task_id","seq");--> statement-breakpoint
CREATE INDEX "task_change_task_created_idx" ON "task_change" USING btree ("task_id","created_at");--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_assignee_user_id_user_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_change" ADD CONSTRAINT "task_change_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_change" ADD CONSTRAINT "task_change_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;
