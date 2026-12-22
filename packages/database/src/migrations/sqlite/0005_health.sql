CREATE TABLE `incident` (
	`key` text PRIMARY KEY NOT NULL,
	`opened` integer NOT NULL,
	`restored` integer,
	`worst` text NOT NULL,
	CONSTRAINT "incident_worst_check" CHECK(worst in ('degraded', 'failed'))
);
