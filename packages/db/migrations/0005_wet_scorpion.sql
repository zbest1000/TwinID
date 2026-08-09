ALTER TABLE "source_registry" ADD COLUMN "opt_out_method" text;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "requires_id" boolean;--> statement-breakpoint
ALTER TABLE "source_registry" ADD COLUMN "removal_notes" text;