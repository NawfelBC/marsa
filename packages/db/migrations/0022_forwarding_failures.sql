ALTER TABLE "forwarding_mailbox_state" ADD COLUMN "failed_uid" bigint;--> statement-breakpoint
ALTER TABLE "forwarding_mailbox_state" ADD COLUMN "failed_attempts" integer DEFAULT 0 NOT NULL;