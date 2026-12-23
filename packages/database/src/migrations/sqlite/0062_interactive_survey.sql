CREATE TABLE `_instrument_copy` AS SELECT * FROM `instrument`;
--> statement-breakpoint
CREATE TABLE `_assessment_result_copy` AS SELECT * FROM `assessment_result`;
--> statement-breakpoint
DROP TABLE `assessment_result`;
--> statement-breakpoint
DROP TABLE `instrument`;
--> statement-breakpoint
CREATE TABLE `instrument` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`version` integer NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`form_version_id` text NOT NULL,
	`rules` text NOT NULL,
	`outputs` text NOT NULL,
	`scale` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`form_version_id`) REFERENCES `form_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "instrument_version_check" CHECK(version > 0),
	CONSTRAINT "instrument_kind_check" CHECK(kind in ('screening', 'calculator', 'quiz', 'survey', 'eligibility')),
	CONSTRAINT "instrument_scale_check" CHECK(scale is null or scale > 0),
	CONSTRAINT "instrument_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
INSERT INTO `instrument` (id, key, version, name, kind, form_version_id, rules, outputs, scale, created_at, updated_at, revision)
SELECT id, key, version, name, kind, form_version_id, rules, outputs, scale, created_at, updated_at, revision FROM `_instrument_copy`;
--> statement-breakpoint
CREATE UNIQUE INDEX `instrument_key_version_uq` ON `instrument` (`key`,`version`);--> statement-breakpoint
CREATE INDEX `instrument_form_version_idx` ON `instrument` (`form_version_id`);--> statement-breakpoint
CREATE TABLE `assessment_result` (
	`id` text PRIMARY KEY NOT NULL,
	`instrument_id` text NOT NULL,
	`submission_id` text,
	`band` text NOT NULL,
	`band_label` text NOT NULL,
	`band_summary` text NOT NULL,
	`score` text,
	`score_formatted` text,
	`reasons` text NOT NULL,
	`assumptions` text NOT NULL,
	`next_step` text NOT NULL,
	`indicative` integer NOT NULL,
	`route_to_human` integer NOT NULL,
	`currency` text,
	`rounding` text,
	`precision` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`instrument_id`) REFERENCES `instrument`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submission_id`) REFERENCES `form_submission`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "assessment_result_indicative_check" CHECK(indicative in (0, 1)),
	CONSTRAINT "assessment_result_route_check" CHECK(route_to_human in (0, 1))
);
--> statement-breakpoint
INSERT INTO `assessment_result` (id, instrument_id, submission_id, band, band_label, band_summary, score, score_formatted, reasons, assumptions, next_step, indicative, route_to_human, currency, rounding, precision, created_at)
SELECT id, instrument_id, submission_id, band, band_label, band_summary, score, score_formatted, reasons, assumptions, next_step, indicative, route_to_human, NULL, NULL, NULL, created_at FROM `_assessment_result_copy`;
--> statement-breakpoint
CREATE UNIQUE INDEX `assessment_result_instrument_submission_uq` ON `assessment_result` (`instrument_id`,`submission_id`);--> statement-breakpoint
CREATE INDEX `assessment_result_submission_idx` ON `assessment_result` (`submission_id`);--> statement-breakpoint
DROP TABLE `_assessment_result_copy`;
--> statement-breakpoint
DROP TABLE `_instrument_copy`;
