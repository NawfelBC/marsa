ALTER TABLE "supplier_invoices" ADD COLUMN "file_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD COLUMN "extracted" jsonb;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD COLUMN "document_kind" text DEFAULT 'invoice' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD COLUMN "rejected_reason" text;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD COLUMN "ai_call_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_invoices_file_uq" ON "supplier_invoices" USING btree ("tenant_id","file_id") WHERE "supplier_invoices"."file_id" is not null;--> statement-breakpoint
-- Tenant integrity (0004): the file must belong to the invoice's tenant.
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");
