CREATE TABLE "consent" (
	"id" text PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"channel" text NOT NULL,
	"purpose" text NOT NULL,
	"version" integer NOT NULL,
	"choice" text NOT NULL,
	"source" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "consent_choice_check" CHECK (choice in ('granted', 'denied'))
);
--> statement-breakpoint
CREATE TABLE "data_request" (
	"id" text PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"kind" text NOT NULL,
	"due" bigint NOT NULL,
	"state" text NOT NULL,
	"hold_reason" text
);
--> statement-breakpoint
CREATE TABLE "preference" (
	"subject" text NOT NULL,
	"purpose" text NOT NULL,
	"channel" text NOT NULL,
	"decision_id" text NOT NULL,
	CONSTRAINT "preference_subject_purpose_channel_pk" PRIMARY KEY("subject","purpose","channel")
);
--> statement-breakpoint
CREATE TABLE "privacy_policy" (
	"purpose" text NOT NULL,
	"version" integer NOT NULL,
	"text_ref" text NOT NULL,
	CONSTRAINT "privacy_policy_purpose_version_pk" PRIMARY KEY("purpose","version")
);
--> statement-breakpoint
ALTER TABLE "preference" ADD CONSTRAINT "preference_decision_id_consent_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."consent"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_subject_purpose_channel_at_idx" ON "consent" USING btree ("subject","purpose","channel","at");
--> statement-breakpoint
INSERT INTO "privacy_policy" ("purpose", "version", "text_ref") VALUES ('analytics', 1, 'privacy-policy:analytics:v1') ON CONFLICT ("purpose", "version") DO NOTHING;
--> statement-breakpoint
INSERT INTO "privacy_policy" ("purpose", "version", "text_ref") VALUES ('marketing_email', 1, 'privacy-policy:marketing-email:v1') ON CONFLICT ("purpose", "version") DO NOTHING;
--> statement-breakpoint
INSERT INTO "privacy_policy" ("purpose", "version", "text_ref") VALUES ('appointment_updates', 1, 'privacy-policy:appointment-updates:v1') ON CONFLICT ("purpose", "version") DO NOTHING;
