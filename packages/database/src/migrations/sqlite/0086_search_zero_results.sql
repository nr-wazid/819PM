CREATE TABLE `search_zero_result` (
	`day` text NOT NULL,
	`scope` text NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`day`, `scope`),
	CONSTRAINT "search_zero_result_scope_check" CHECK(scope in ('public', 'staff', 'portal')),
	CONSTRAINT "search_zero_result_count_check" CHECK(count >= 0)
);
