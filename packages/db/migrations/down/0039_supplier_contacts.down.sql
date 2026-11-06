-- Reverses 0039_supplier_contacts (B271). Run with `pnpm --filter @marsa/db migrate:down 0039` (after 0040's).
-- The contacts 0039 made from supplier emails are removed (anything pointing at them is cleared first), a
-- contact it made the default is not any more, and the new columns go. Contacts people added since stay
-- as plain contacts (name, email, phone): no data the old schema can hold is lost. Requests to a supplier
-- that no contact fitted (`needs_pick`) were never sent and are removed. Finally 0039 is forgotten by the
-- migrator so `pnpm db:migrate` applies it again.
-- A contact 0039 made that a person has since changed (a name, phone, job title or notes) is kept as a
-- plain contact: only the ones still exactly as 0039 made them go.
UPDATE "contacts" c SET "added_by" = 'migration_edited'
FROM "organizations" o
WHERE o."id" = c."organization_id" AND c."added_by" = 'migration'
  AND (c."name" <> o."name" OR c."phone" IS NOT NULL OR c."role_title" IS NOT NULL OR c."notes" IS NOT NULL
    OR c."whatsapp_phone" IS NOT NULL OR c."salutation" IS NOT NULL);--> statement-breakpoint
UPDATE "messages" SET "contact_id" = NULL
WHERE "contact_id" IN (SELECT "id" FROM "contacts" WHERE "added_by" = 'migration');--> statement-breakpoint
UPDATE "quotes" SET "contact_id" = NULL
WHERE "contact_id" IN (SELECT "id" FROM "contacts" WHERE "added_by" = 'migration');--> statement-breakpoint
ALTER TABLE "rate_request_recipients" DROP CONSTRAINT IF EXISTS "rate_request_recipients_contact_id_tenant_fk";--> statement-breakpoint
ALTER TABLE "rate_request_recipients" DROP CONSTRAINT IF EXISTS "rate_request_recipients_contact_id_contacts_id_fk";--> statement-breakpoint
ALTER TABLE "rate_responses" DROP CONSTRAINT IF EXISTS "rate_responses_contact_id_tenant_fk";--> statement-breakpoint
ALTER TABLE "rate_responses" DROP CONSTRAINT IF EXISTS "rate_responses_contact_id_contacts_id_fk";--> statement-breakpoint
ALTER TABLE "rate_request_recipients" DROP COLUMN IF EXISTS "contact_id";--> statement-breakpoint
ALTER TABLE "rate_request_recipients" DROP COLUMN IF EXISTS "routing";--> statement-breakpoint
ALTER TABLE "rate_responses" DROP COLUMN IF EXISTS "contact_id";--> statement-breakpoint
UPDATE "contacts" SET "is_primary" = false WHERE "added_by" = 'migration_default';--> statement-breakpoint
DELETE FROM "contacts" WHERE "added_by" = 'migration';--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "active";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "priority";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "notes";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "coverage";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "suggested_coverage";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "added_by";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN IF EXISTS "suggestion_dismissed_at";--> statement-breakpoint
DELETE FROM "rate_request_recipients" WHERE "status" = 'needs_pick';--> statement-breakpoint
ALTER TABLE "rate_request_recipients" DROP CONSTRAINT "rate_request_recipients_status_check";--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_status_check" CHECK ("rate_request_recipients"."status" in ('pending', 'replied', 'declined', 'no_reply'));--> statement-breakpoint
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1793961744744;
