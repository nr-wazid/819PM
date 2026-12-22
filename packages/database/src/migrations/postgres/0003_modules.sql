CREATE TABLE "activation" (
	"key" text PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"generation" integer NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "activation_state_check" CHECK (state in ('inactive', 'active', 'failed')),
	CONSTRAINT "activation_generation_check" CHECK (generation > 0),
	CONSTRAINT "activation_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "manifest" (
	"key" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"requires" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"config_schema" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transition" (
	"key" text NOT NULL,
	"generation" integer NOT NULL,
	"stage" text NOT NULL,
	"at" bigint NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "transition_key_generation_stage_pk" PRIMARY KEY("key","generation","stage")
);
--> statement-breakpoint
ALTER TABLE "activation" ADD CONSTRAINT "activation_key_manifest_key_fk" FOREIGN KEY ("key") REFERENCES "public"."manifest"("key") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "manifest" ("key", "version", "requires", "provides", "config_schema") VALUES ('core', '1.0.0', '[]'::jsonb, '{"routes":["/live","/ready","/api/v1/version"],"core":true}'::jsonb, '{}'::jsonb) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "manifest" ("key", "version", "requires", "provides", "config_schema") VALUES ('identity', '1.0.0', '[{"key":"core","version":"1.0.0"}]'::jsonb, '{"routes":["/api/auth","/api/v1/setup","/api/v1/installation"]}'::jsonb, '{}'::jsonb) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "manifest" ("key", "version", "requires", "provides", "config_schema") VALUES ('authorization', '1.0.0', '[{"key":"identity","version":"1.0.0"}]'::jsonb, '{"routes":["/api/v1/roles","/api/v1/roles/:roleId/preview","/api/v1/roles/:roleId/grants","/api/v1/policy/authorize"]}'::jsonb, '{}'::jsonb) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "manifest" ("key", "version", "requires", "provides", "config_schema") VALUES ('security', '1.0.0', '[{"key":"authorization","version":"1.0.0"}]'::jsonb, '{"routes":["/api/v1/audit"]}'::jsonb, '{}'::jsonb) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "manifest" ("key", "version", "requires", "provides", "config_schema") VALUES ('exports', '1.0.0', '[{"key":"authorization","version":"1.0.0"}]'::jsonb, '{"routes":["/api/v1/exports"]}'::jsonb, '{"type":"object","properties":{"format":{"type":"string"}}}'::jsonb) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "activation" ("key", "state", "config", "generation", "updated_at", "revision") VALUES ('core', 'active', '{}'::jsonb, 1, 0, 1) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "activation" ("key", "state", "config", "generation", "updated_at", "revision") VALUES ('identity', 'active', '{}'::jsonb, 1, 0, 1) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "activation" ("key", "state", "config", "generation", "updated_at", "revision") VALUES ('authorization', 'active', '{}'::jsonb, 1, 0, 1) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "activation" ("key", "state", "config", "generation", "updated_at", "revision") VALUES ('security', 'active', '{}'::jsonb, 1, 0, 1) ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "activation" ("key", "state", "config", "generation", "updated_at", "revision") VALUES ('exports', 'inactive', '{"format":"json"}'::jsonb, 1, 0, 1) ON CONFLICT ("key") DO NOTHING;
