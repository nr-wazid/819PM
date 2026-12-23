PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_job` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`due_at` integer NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`lease_until` integer,
	`fence` integer DEFAULT 0 NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`payload` text NOT NULL,
	`trace` text NOT NULL,
	`timeout_ms` integer,
	`concurrency_key` text,
	`concurrency_limit` integer,
	`module_key` text,
	`module_generation` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "job_state_check" CHECK(state in ('pending', 'leased', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "job_fence_check" CHECK(fence >= 0),
	CONSTRAINT "job_attempt_check" CHECK(attempt >= 0),
	CONSTRAINT "job_revision_check" CHECK(revision > 0),
	CONSTRAINT "job_module_binding_check" CHECK((module_key is null and module_generation is null) or (module_key is not null)),
	CONSTRAINT "job_module_generation_check" CHECK(module_generation is null or module_generation > 0)
);
--> statement-breakpoint
INSERT INTO `__new_job`("id", "kind", "dedupe_key", "due_at", "priority", "state", "lease_until", "fence", "attempt", "payload", "trace", "timeout_ms", "concurrency_key", "concurrency_limit", "module_key", "module_generation", "created_at", "updated_at", "revision") SELECT "id", "kind", "dedupe_key", "due_at", "priority", "state", "lease_until", "fence", "attempt", "payload", "trace", "timeout_ms", "concurrency_key", "concurrency_limit", "module_key", "module_generation", "created_at", "updated_at", "revision" FROM `job`;--> statement-breakpoint
DROP TABLE `job`;--> statement-breakpoint
ALTER TABLE `__new_job` RENAME TO `job`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `job_dedupe_key_unique` ON `job` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `job_state_due_idx` ON `job` (`state`,`due_at`);
--> statement-breakpoint
UPDATE manifest SET provides = '{"routes":["/api/v1/exports"],"actions":["exports.run"],"searchRegistrations":["exports.runs"]}' WHERE key = 'exports';
