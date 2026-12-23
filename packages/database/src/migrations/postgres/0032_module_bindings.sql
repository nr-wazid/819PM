ALTER TABLE "job" ADD COLUMN "module_key" text;--> statement-breakpoint
ALTER TABLE "job" ADD COLUMN "module_generation" integer;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_module_binding_check" CHECK ((module_key is null and module_generation is null) or (module_key is not null));--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_module_generation_check" CHECK (module_generation is null or module_generation > 0);
--> statement-breakpoint
UPDATE manifest SET provides = '{"routes":["/api/v1/exports"],"actions":["exports.run"],"searchRegistrations":["exports.runs"]}'::jsonb WHERE key = 'exports';
