ALTER TABLE "documents" ADD COLUMN "extracted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "feed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "audit_log_feed_idx" ON "audit_log" USING btree ("tenant_id","created_at") WHERE "audit_log"."feed";