ALTER TABLE "rate_request_recipients" ADD COLUMN "leg" text DEFAULT 'main' NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_requests" ADD COLUMN "legs" jsonb;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "leg" text DEFAULT 'main' NOT NULL;