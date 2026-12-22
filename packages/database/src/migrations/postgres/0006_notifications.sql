CREATE TABLE "notice" (
	"id" text PRIMARY KEY NOT NULL,
	"recipient_user_id" text NOT NULL,
	"source_key" text NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"severity" text NOT NULL,
	"read_at" bigint,
	"created_at" bigint NOT NULL,
	CONSTRAINT "notice_severity_check" CHECK (severity in ('info', 'warning', 'critical'))
);
--> statement-breakpoint
CREATE TABLE "notice_preference" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"channel" text NOT NULL,
	"mode" text NOT NULL,
	CONSTRAINT "notice_preference_user_id_kind_channel_pk" PRIMARY KEY("user_id","kind","channel"),
	CONSTRAINT "notice_preference_mode_check" CHECK (mode in ('immediate', 'digest', 'off'))
);
--> statement-breakpoint
ALTER TABLE "notice" ADD CONSTRAINT "notice_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_preference" ADD CONSTRAINT "notice_preference_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notice_recipient_source_uq" ON "notice" USING btree ("recipient_user_id","source_key");--> statement-breakpoint
CREATE INDEX "notice_recipient_read_idx" ON "notice" USING btree ("recipient_user_id","read_at");