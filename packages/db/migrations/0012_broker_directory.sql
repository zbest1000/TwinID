CREATE TABLE "directory_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"field" text NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb,
	"actor" text NOT NULL,
	"actor_user_id" uuid,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "directory_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"url" text NOT NULL,
	"http_status" integer,
	"final_url" text,
	"fingerprint" text,
	"detail" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "directory_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"origin" text NOT NULL,
	"source_url" text,
	"source_label" text,
	"retrieved_at" timestamp with time zone NOT NULL,
	"counts" jsonb NOT NULL,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "directory_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"field" text NOT NULL,
	"current_value" jsonb,
	"suggested_value" jsonb NOT NULL,
	"origin" text NOT NULL,
	"source_url" text,
	"retrieved_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "contact_emails" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "contact_url" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "privacy_policy_url" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "requires_email_verification" boolean;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "requires_phone_verification" boolean;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "requires_account" boolean;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "requires_listing_url" boolean;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "opt_out_on_listing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "parent_source_id" uuid;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "priority_tier" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "scan_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "provenance" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "import_keys" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "directory_status" text DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "last_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "verified_by" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "verified_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "last_check_outcome" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "last_http_status" integer;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "consecutive_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "consecutive_unchecked" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "next_check_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "baseline_url" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "baseline_fingerprint" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "observed_url" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "observed_fingerprint" text;--> statement-breakpoint
ALTER TABLE "directory_changes" ADD CONSTRAINT "directory_changes_source_id_source_registry_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_changes" ADD CONSTRAINT "directory_changes_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_checks" ADD CONSTRAINT "directory_checks_source_id_source_registry_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_imports" ADD CONSTRAINT "directory_imports_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_suggestions" ADD CONSTRAINT "directory_suggestions_source_id_source_registry_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "directory_suggestions" ADD CONSTRAINT "directory_suggestions_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_directory_changes_source" ON "directory_changes" USING btree ("source_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_directory_checks_source" ON "directory_checks" USING btree ("source_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_directory_suggestions_pending" ON "directory_suggestions" USING btree ("source_id","field","origin") WHERE "directory_suggestions"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "source_registry" ADD CONSTRAINT "source_registry_parent_source_id_source_registry_id_fk" FOREIGN KEY ("parent_source_id") REFERENCES "public"."source_registry"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_registry" ADD CONSTRAINT "source_registry_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_source_registry_next_check" ON "source_registry" USING btree ("next_check_at");--> statement-breakpoint
CREATE INDEX "idx_source_registry_parent" ON "source_registry" USING btree ("parent_source_id");--> statement-breakpoint
-- Backfill (hand-written). Existing rows move to the new vocabulary before the CHECKs apply.
UPDATE "source_registry" SET
	"scan_enabled" = ("source_type" IN ('property_record','business_record') OR ("source_type" = 'broker' AND "opt_out_method" IS NOT NULL)),
	"contact_emails" = CASE WHEN "contact_email" IS NULL THEN '{}'::text[] ELSE ARRAY["contact_email"] END,
	"provenance" = CASE
		WHEN "source_type" NOT IN ('broker','property_record','business_record') THEN '{}'::jsonb
		ELSE jsonb_strip_nulls(jsonb_build_object(
			'optOutUrl', CASE WHEN "opt_out_url" IS NOT NULL THEN jsonb_build_object('origin', CASE WHEN "jurisdiction" = 'CA' AND "opt_out_method" IS NULL THEN 'ca_registry' ELSE 'curated' END) END,
			'optOutMethod', CASE WHEN "opt_out_method" IS NOT NULL THEN jsonb_build_object('origin', 'curated') END,
			'baseUrl', CASE WHEN "base_url" IS NOT NULL THEN jsonb_build_object('origin', CASE WHEN "jurisdiction" = 'CA' THEN 'ca_registry' ELSE 'curated' END) END,
			'contactEmails', CASE WHEN "contact_email" IS NOT NULL THEN jsonb_build_object('origin', 'ca_registry') END
		)) END;--> statement-breakpoint
UPDATE "source_registry" SET "opt_out_method" = CASE "opt_out_method"
	WHEN 'form' THEN 'online_form'
	WHEN 'account' THEN 'account_required'
	WHEN 'email' THEN 'email'
	WHEN 'phone' THEN 'phone'
	WHEN 'mail' THEN 'mail'
	ELSE NULL END;--> statement-breakpoint
-- The two generic seed notes are replaced by instructions generated from the fields.
UPDATE "source_registry" SET "removal_notes" = NULL WHERE "source_type" = 'broker' AND "removal_notes" IN (
	'Self-serve web opt-out at the listed URL; typically confirmed by email or phone.',
	'Opt out by phone or email to the broker; expect a slower, manual process.');--> statement-breakpoint
ALTER TABLE "source_registry" ADD CONSTRAINT "source_registry_opt_out_method_check" CHECK ("source_registry"."opt_out_method" IS NULL OR "source_registry"."opt_out_method" IN ('online_form','email','online_and_email','mail','phone','account_required','parent_handles','none_known'));--> statement-breakpoint
ALTER TABLE "source_registry" ADD CONSTRAINT "source_registry_directory_status_check" CHECK ("source_registry"."directory_status" IN ('unverified','verified','changed','broken'));--> statement-breakpoint
ALTER TABLE "source_registry" ADD CONSTRAINT "source_registry_priority_tier_check" CHECK ("source_registry"."priority_tier" BETWEEN 1 AND 3);--> statement-breakpoint
ALTER TABLE "source_registry" ADD CONSTRAINT "source_registry_not_own_parent_check" CHECK ("source_registry"."parent_source_id" IS DISTINCT FROM "source_registry"."id");