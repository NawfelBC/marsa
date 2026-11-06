ALTER TABLE "rate_request_recipients" DROP CONSTRAINT "rate_request_recipients_status_check";--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "priority" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "coverage" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "suggested_coverage" jsonb;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "added_by" text;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD COLUMN "routing" jsonb;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_status_check" CHECK ("rate_request_recipients"."status" in ('pending', 'replied', 'declined', 'no_reply', 'needs_pick'));--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_contact_id_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_contact_id_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts" ("tenant_id", "id");--> statement-breakpoint
-- B271: every email address on a supplier becomes one of its contacts, with no tags (it covers every leg,
-- mode and lane), named after the company. An address already on a contact of that supplier is not added
-- twice. Reversed by migrations/down/0039_supplier_contacts.down.sql.
INSERT INTO "contacts" ("tenant_id", "organization_id", "name", "email", "is_primary", "added_by")
SELECT DISTINCT ON (o."tenant_id", o."id", lower(trim(e.email)))
  o."tenant_id", o."id", o."name", trim(e.email), false, 'migration'
FROM "organizations" o
CROSS JOIN LATERAL unnest(o."emails") WITH ORDINALITY AS e(email, n)
WHERE (o."kind" IN ('partner_agent', 'carrier', 'supplier')
    OR o."roles" && ARRAY['partner_agent', 'carrier', 'supplier']::text[])
  AND trim(e.email) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "contacts" c
    WHERE c."tenant_id" = o."tenant_id" AND c."organization_id" = o."id"
      AND lower(trim(c."email")) = lower(trim(e.email)))
ORDER BY o."tenant_id", o."id", lower(trim(e.email)), e.n;--> statement-breakpoint
-- The supplier's first address is its default contact, unless one of its contacts already is. A contact
-- that existed before and became the default is marked so the reversal can undo just that.
WITH firsts AS (
  SELECT o."tenant_id", o."id" AS org_id,
    (SELECT lower(trim(x)) FROM unnest(o."emails") WITH ORDINALITY AS u(x, n)
      WHERE trim(x) <> '' ORDER BY n LIMIT 1) AS email
  FROM "organizations" o
  WHERE (o."kind" IN ('partner_agent', 'carrier', 'supplier')
      OR o."roles" && ARRAY['partner_agent', 'carrier', 'supplier']::text[])
    AND NOT EXISTS (
      SELECT 1 FROM "contacts" c
      WHERE c."tenant_id" = o."tenant_id" AND c."organization_id" = o."id" AND c."is_primary")
), pick AS (
  SELECT DISTINCT ON (f."tenant_id", f.org_id) c."id"
  FROM firsts f
  JOIN "contacts" c ON c."tenant_id" = f."tenant_id" AND c."organization_id" = f.org_id
    AND lower(trim(c."email")) = f.email
  ORDER BY f."tenant_id", f.org_id, c."created_at", c."id"
)
UPDATE "contacts" c
SET "is_primary" = true,
  "added_by" = CASE WHEN c."added_by" = 'migration' THEN 'migration' ELSE 'migration_default' END
FROM pick WHERE c."id" = pick."id";
