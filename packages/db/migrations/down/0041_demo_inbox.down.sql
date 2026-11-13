-- Reverses 0041_demo_inbox (B280): the live demo inbox's settings are dropped and the stream forgets the
-- `inbound` event (its rows are deleted first). `pnpm --filter @marsa/db migrate:down 0041`.
DELETE FROM "crew_events" WHERE "type" = 'inbound';--> statement-breakpoint
ALTER TABLE "crew_events" DROP CONSTRAINT "crew_events_type_check";--> statement-breakpoint
ALTER TABLE "crew_events" ADD CONSTRAINT "crew_events_type_check" CHECK ("crew_events"."type" in ('task.started', 'step', 'task.done', 'task.waiting_approval', 'task.failed', 'counter', 'catch'));--> statement-breakpoint
DROP TABLE IF EXISTS "demo_inboxes";--> statement-breakpoint
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1794604060791;
