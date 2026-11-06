-- Reverses 0040_contact_suggestion_dismissed (B274): dismissed suggestions are forgotten (they may be
-- suggested again). Run before 0039's down script: `pnpm --filter @marsa/db migrate:down 0040`.
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "suggestion_dismissed_at";--> statement-breakpoint
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1793964896440;
