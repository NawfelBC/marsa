-- Older duplicates (two open requests for one quote, from a past race) are closed so the index can hold.
UPDATE "rate_requests" r SET "status" = 'closed', "updated_at" = now()
WHERE r."quote_id" IS NOT NULL AND r."status" <> 'closed' AND EXISTS (
  SELECT 1 FROM "rate_requests" n
  WHERE n."tenant_id" = r."tenant_id" AND n."quote_id" = r."quote_id" AND n."status" <> 'closed'
    AND (n."created_at", n."id") > (r."created_at", r."id")
);--> statement-breakpoint
CREATE UNIQUE INDEX "rate_requests_open_quote_uq" ON "rate_requests" USING btree ("tenant_id","quote_id") WHERE "rate_requests"."status" <> 'closed' and "rate_requests"."quote_id" is not null;
