ALTER TABLE "monitoring_rules" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "monitoring_rules" ADD COLUMN "consecutive_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "monitoring_rules" ADD COLUMN "last_digest_sent_at" timestamp with time zone;--> statement-breakpoint
-- Data fix (hand-written): concurrent GET /monitoring calls could create duplicate
-- rules for one identity. Keep the oldest per identity so the unique index can build.
DELETE FROM "monitoring_rules" a USING "monitoring_rules" b
  WHERE a."identity_id" = b."identity_id"
    AND (a."created_at", a."id") > (b."created_at", b."id");--> statement-breakpoint
-- Data fix (hand-written): rules were created with next_run_at NULL, which the sweep
-- never picks up. Schedule them one interval after their last run (or creation).
UPDATE "monitoring_rules"
  SET "next_run_at" = COALESCE("last_run_at", "created_at") + interval '7 days'
  WHERE "next_run_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_monitoring_rules_identity" ON "monitoring_rules" USING btree ("identity_id");
