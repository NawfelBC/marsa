ALTER TABLE "mailboxes" ADD COLUMN "subscription_id" text;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "subscription_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "last_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "last_error" text;--> statement-breakpoint
CREATE UNIQUE INDEX "mailboxes_subscription_uq" ON "mailboxes" USING btree ("subscription_id");