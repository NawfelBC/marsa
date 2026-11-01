ALTER TABLE "messages" ADD COLUMN "rates_read_at" timestamp with time zone;--> statement-breakpoint
-- Past mail sorted before this column existed was read then: mark it so earlier imports read as done.
UPDATE "messages" SET "rates_read_at" = "created_at" WHERE "source" IN ('history', 'upload') AND "status" <> 'new';
