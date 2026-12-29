ALTER TYPE "public"."finding_status" ADD VALUE 'reappeared';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "mfa_last_step" integer;