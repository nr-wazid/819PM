CREATE TABLE "timing_span" (
	"id" text PRIMARY KEY NOT NULL,
	"trace" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"started_at" bigint NOT NULL,
	"duration_ms" integer NOT NULL,
	"outcome" text NOT NULL,
	"attributes" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "timing_span_kind_check" CHECK (kind in ('request', 'job', 'provider')),
	CONSTRAINT "timing_span_duration_check" CHECK (duration_ms >= 0)
);
--> statement-breakpoint
CREATE INDEX "timing_span_trace_started_idx" ON "timing_span" USING btree ("trace","started_at");--> statement-breakpoint
CREATE INDEX "timing_span_started_idx" ON "timing_span" USING btree ("started_at");