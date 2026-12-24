ALTER TABLE "crm_import_run" ADD COLUMN "installation_id" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "crm_import_run" ADD COLUMN "actor_key" text DEFAULT 'legacy' NOT NULL;
--> statement-breakpoint
UPDATE "crm_import_run" SET "installation_id" = COALESCE((SELECT "id" FROM "installation" LIMIT 1), '');
--> statement-breakpoint
DROP INDEX "crm_import_run_idempotency_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_import_run_scope_idempotency_uq" ON "crm_import_run" USING btree ("installation_id","actor_key","idempotency_key");--> statement-breakpoint
ALTER TABLE "crm_bulk_run" ADD COLUMN "installation_id" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "crm_bulk_run" ADD COLUMN "actor_key" text DEFAULT 'legacy' NOT NULL;
--> statement-breakpoint
UPDATE "crm_bulk_run" SET "installation_id" = COALESCE((SELECT "id" FROM "installation" LIMIT 1), '');
--> statement-breakpoint
DROP INDEX "crm_bulk_run_idempotency_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_bulk_run_scope_idempotency_uq" ON "crm_bulk_run" USING btree ("installation_id","actor_key","idempotency_key");
