-- Reverses 0042_import_rate_sheet_approval (B281): "Import this rate sheet?" approvals are deleted (the
-- rate sheets already imported from them stay), then the old kind check is back.
-- `pnpm --filter @marsa/db migrate:down 0042`.
DELETE FROM "whatsapp_confirmations" WHERE "approval_id" IN (SELECT "id" FROM "approvals" WHERE "kind" = 'import_rate_sheet');--> statement-breakpoint
DELETE FROM "approvals" WHERE "kind" = 'import_rate_sheet';--> statement-breakpoint
ALTER TABLE "approvals" DROP CONSTRAINT "approvals_kind_check";--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_kind_check" CHECK ("approvals"."kind" in ('send_quote', 'send_email', 'send_whatsapp', 'send_chase', 'send_followup', 'send_payment_reminder', 'send_rate_requests', 'post_supplier_invoice', 'resolve_mismatch', 'bill_unbilled_cost', 'submit_tender', 'link_message'));--> statement-breakpoint
DELETE FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = 1794605139384;
