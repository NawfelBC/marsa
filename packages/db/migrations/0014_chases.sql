ALTER TABLE "document_requirements" ADD COLUMN "snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD COLUMN "escalated_at" timestamp with time zone;