CREATE TABLE "incident" (
	"key" text PRIMARY KEY NOT NULL,
	"opened" bigint NOT NULL,
	"restored" bigint,
	"worst" text NOT NULL,
	CONSTRAINT "incident_worst_check" CHECK (worst in ('degraded', 'failed'))
);
