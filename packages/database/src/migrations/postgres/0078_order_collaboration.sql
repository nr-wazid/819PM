CREATE TABLE "order_assignment" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"from_user_id" text NOT NULL,
	"to_user_id" text NOT NULL,
	"reason" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "order_assignment_order_idx" ON "order_assignment" USING btree ("order_id");--> statement-breakpoint
CREATE TABLE "order_follow_up" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"source_key" text NOT NULL,
	"title" text NOT NULL,
	"assignee_user_id" text NOT NULL,
	"due_at" bigint,
	"priority" integer DEFAULT 3 NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"task_id" text,
	"reason" text,
	"created_by_user_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "order_follow_up_priority_check" CHECK (priority between 1 and 5),
	CONSTRAINT "order_follow_up_state_check" CHECK (state in ('open', 'done', 'cancelled')),
	CONSTRAINT "order_follow_up_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "order_follow_up_source_key_uq" ON "order_follow_up" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "order_follow_up_order_state_idx" ON "order_follow_up" USING btree ("order_id","state");--> statement-breakpoint
ALTER TABLE "order_assignment" ADD CONSTRAINT "order_assignment_order_id_service_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."service_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_assignment" ADD CONSTRAINT "order_assignment_from_user_id_user_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_assignment" ADD CONSTRAINT "order_assignment_to_user_id_user_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_assignment" ADD CONSTRAINT "order_assignment_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_follow_up" ADD CONSTRAINT "order_follow_up_order_id_service_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."service_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_follow_up" ADD CONSTRAINT "order_follow_up_assignee_user_id_user_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_follow_up" ADD CONSTRAINT "order_follow_up_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_follow_up" ADD CONSTRAINT "order_follow_up_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE no action ON UPDATE no action;
