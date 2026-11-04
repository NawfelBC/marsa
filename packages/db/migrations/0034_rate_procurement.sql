ALTER TABLE "quotes" ADD COLUMN "better_rate_response_id" uuid;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD COLUMN "replied_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD COLUMN "flagged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rate_requests" ADD COLUMN "chosen_response_id" uuid;--> statement-breakpoint
ALTER TABLE "rate_requests" ADD COLUMN "recommendation" jsonb;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "offer" jsonb;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "source" text DEFAULT 'email' NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "all_in_minor" bigint;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "flags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "late" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_source_check" CHECK ("rate_responses"."source" in ('email', 'pasted', 'screenshot', 'simulated'));