CREATE TABLE "booking_series" (
	"id" text PRIMARY KEY NOT NULL,
	"rule" jsonb NOT NULL,
	"zone" text NOT NULL,
	"until" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_hold" (
	"id" text PRIMARY KEY NOT NULL,
	"service_id" text NOT NULL,
	"location_id" text NOT NULL,
	"owner_key" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"contact" jsonb NOT NULL,
	"start_at" bigint NOT NULL,
	"end_at" bigint NOT NULL,
	"occupied_from" bigint NOT NULL,
	"occupied_to" bigint NOT NULL,
	"zone" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"terms" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_hold_state_check" CHECK (state in ('active', 'converted', 'expired', 'released')),
	CONSTRAINT "booking_hold_range_check" CHECK (end_at > start_at and occupied_to > occupied_from),
	CONSTRAINT "booking_hold_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "booking_hold_idempotency_uq" ON "booking_hold" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "booking_hold_location_window_idx" ON "booking_hold" USING btree ("location_id","start_at","end_at");--> statement-breakpoint
CREATE INDEX "booking_hold_state_expires_idx" ON "booking_hold" USING btree ("state","expires_at");--> statement-breakpoint
CREATE TABLE "booking" (
	"id" text PRIMARY KEY NOT NULL,
	"hold_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"service_id" text NOT NULL,
	"location_id" text NOT NULL,
	"start_at" bigint NOT NULL,
	"end_at" bigint NOT NULL,
	"occupied_from" bigint NOT NULL,
	"occupied_to" bigint NOT NULL,
	"zone" text NOT NULL,
	"status" text NOT NULL,
	"series_id" text,
	"policy" jsonb NOT NULL,
	"identity_status" text NOT NULL,
	"review_id" text,
	"activity_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"cancelled_at" bigint,
	"completed_at" bigint,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_status_check" CHECK (status in ('confirmed', 'cancelled', 'completed', 'no_show')),
	CONSTRAINT "booking_range_check" CHECK (end_at > start_at and occupied_to > occupied_from),
	CONSTRAINT "booking_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "booking_hold_uq" ON "booking" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "booking_location_start_idx" ON "booking" USING btree ("location_id","start_at");--> statement-breakpoint
CREATE INDEX "booking_contact_idx" ON "booking" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "booking_status_idx" ON "booking" USING btree ("status");--> statement-breakpoint
CREATE TABLE "booking_allocation" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"booking_id" text,
	"kind" text NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"from_utc" bigint NOT NULL,
	"to_utc" bigint NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_allocation_status_check" CHECK (status in ('active', 'converted', 'released')),
	CONSTRAINT "booking_allocation_units_check" CHECK (units > 0),
	CONSTRAINT "booking_allocation_range_check" CHECK (to_utc > from_utc),
	CONSTRAINT "booking_allocation_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "booking_allocation_resource_range_idx" ON "booking_allocation" USING btree ("resource_id","from_utc","to_utc");--> statement-breakpoint
CREATE INDEX "booking_allocation_hold_idx" ON "booking_allocation" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "booking_allocation_booking_idx" ON "booking_allocation" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "booking_allocation_status_idx" ON "booking_allocation" USING btree ("status");--> statement-breakpoint
CREATE TABLE "booking_history" (
	"id" text PRIMARY KEY NOT NULL,
	"booking_id" text NOT NULL,
	"seq" integer NOT NULL,
	"action" text NOT NULL,
	"actor_key" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "booking_history_seq_check" CHECK (seq > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "booking_history_booking_seq_uq" ON "booking_history" USING btree ("booking_id","seq");--> statement-breakpoint
ALTER TABLE "booking_hold" ADD CONSTRAINT "booking_hold_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_hold" ADD CONSTRAINT "booking_hold_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_hold_id_booking_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."booking_hold"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_series_id_booking_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."booking_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_allocation" ADD CONSTRAINT "booking_allocation_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_allocation" ADD CONSTRAINT "booking_allocation_hold_id_booking_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."booking_hold"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_allocation" ADD CONSTRAINT "booking_allocation_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_history" ADD CONSTRAINT "booking_history_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE cascade ON UPDATE no action;
