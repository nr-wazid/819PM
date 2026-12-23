CREATE TABLE "queue_state" (
	"location_id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "queue_state_version_check" CHECK (version >= 0)
);
--> statement-breakpoint
CREATE TABLE "queue_ticket" (
	"id" text PRIMARY KEY NOT NULL,
	"location_id" text NOT NULL,
	"day" text NOT NULL,
	"number" integer NOT NULL,
	"booking_id" text,
	"contact_id" text,
	"urgency" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"arrived_at" bigint NOT NULL,
	"called_at" bigint,
	"completed_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "queue_ticket_number_check" CHECK (number > 0),
	CONSTRAINT "queue_ticket_urgency_check" CHECK (urgency >= 0 and urgency <= 10),
	CONSTRAINT "queue_ticket_state_check" CHECK (state in ('waiting', 'called', 'serving', 'completed', 'skipped', 'left')),
	CONSTRAINT "queue_ticket_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "queue_ticket_location_day_number_uq" ON "queue_ticket" USING btree ("location_id","day","number");--> statement-breakpoint
CREATE UNIQUE INDEX "queue_ticket_booking_uq" ON "queue_ticket" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "queue_ticket_queue_idx" ON "queue_ticket" USING btree ("location_id","day","state","urgency","arrived_at");--> statement-breakpoint
CREATE TABLE "queue_wait_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"location_id" text NOT NULL,
	"service_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"window" jsonb NOT NULL,
	"joined_at" bigint NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "queue_wait_entry_state_check" CHECK (state in ('waiting', 'invited', 'accepted', 'declined', 'expired', 'left')),
	CONSTRAINT "queue_wait_entry_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "queue_wait_entry_queue_idx" ON "queue_wait_entry" USING btree ("location_id","service_id","state","joined_at");--> statement-breakpoint
CREATE TABLE "queue_wait_invitation" (
	"id" text PRIMARY KEY NOT NULL,
	"entry_id" text NOT NULL,
	"location_id" text NOT NULL,
	"service_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"until_at" bigint NOT NULL,
	"state" text DEFAULT 'offered' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "queue_wait_invitation_state_check" CHECK (state in ('offered', 'accepted', 'declined', 'expired')),
	CONSTRAINT "queue_wait_invitation_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "queue_wait_invitation_hold_uq" ON "queue_wait_invitation" USING btree ("hold_id");--> statement-breakpoint
CREATE UNIQUE INDEX "queue_wait_invitation_entry_uq" ON "queue_wait_invitation" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "queue_wait_invitation_offered_idx" ON "queue_wait_invitation" USING btree ("location_id","state","until_at");--> statement-breakpoint
ALTER TABLE "queue_state" ADD CONSTRAINT "queue_state_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_ticket" ADD CONSTRAINT "queue_ticket_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_ticket" ADD CONSTRAINT "queue_ticket_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_ticket" ADD CONSTRAINT "queue_ticket_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_entry" ADD CONSTRAINT "queue_wait_entry_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_entry" ADD CONSTRAINT "queue_wait_entry_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_entry" ADD CONSTRAINT "queue_wait_entry_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_invitation" ADD CONSTRAINT "queue_wait_invitation_entry_id_queue_wait_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."queue_wait_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_invitation" ADD CONSTRAINT "queue_wait_invitation_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_invitation" ADD CONSTRAINT "queue_wait_invitation_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_wait_invitation" ADD CONSTRAINT "queue_wait_invitation_hold_id_booking_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."booking_hold"("id") ON DELETE no action ON UPDATE no action;
