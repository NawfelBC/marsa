-- Tenant integrity (04-architecture §6, 10-testing #58): a row can only point at rows of its own tenant.
-- Each foreign key between two tenant-owned tables gets a composite twin (tenant_id, x_id) → (tenant_id, id),
-- so a forged or mistaken id from another tenant is refused by the database, whatever the code does.
-- The single-column keys stay (they carry the delete behaviour). approvals.decided_by_operator_id is left
-- out: it holds an operator, whose user row has no tenant. Tables whose tenant_id is nullable (audit_log,
-- ai_calls, request_log, eval_cases, user_tokens) are system records and keep plain keys.
-- tenancy.int.test.ts fails if a new foreign key between tenant tables lacks its twin.
CREATE UNIQUE INDEX "ai_calls_tenant_id_id_key" ON "ai_calls" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_tenant_id_id_key" ON "approvals" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "connections_tenant_id_id_key" ON "connections" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_tenant_id_id_key" ON "contacts" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "documents_tenant_id_id_key" ON "documents" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "files_tenant_id_id_key" ON "files" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_sources_tenant_id_id_key" ON "knowledge_sources" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "mailboxes_tenant_id_id_key" ON "mailboxes" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "messages_tenant_id_id_key" ON "messages" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_tenant_id_id_key" ON "organizations" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "outbound_messages_tenant_id_id_key" ON "outbound_messages" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_tenant_id_id_key" ON "quotes" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rate_mapping_templates_tenant_id_id_key" ON "rate_mapping_templates" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rate_requests_tenant_id_id_key" ON "rate_requests" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rate_sheets_tenant_id_id_key" ON "rate_sheets" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rates_tenant_id_id_key" ON "rates" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "shipments_tenant_id_id_key" ON "shipments" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "tenders_tenant_id_id_key" ON "tenders" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "users_tenant_id_id_key" ON "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_assigned_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "assigned_user_id") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decided_by_tenant_fk" FOREIGN KEY ("tenant_id", "decided_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_ai_call_id_tenant_fk" FOREIGN KEY ("tenant_id", "ai_call_id") REFERENCES "ai_calls" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_outbound_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "outbound_message_id") REFERENCES "outbound_messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_recipient_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "recipient_user_id") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "charge_codes" ADD CONSTRAINT "charge_codes_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_approval_id_tenant_fk" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "approvals" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_resolved_by_tenant_fk" FOREIGN KEY ("tenant_id", "resolved_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_customer_id_tenant_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_document_id_tenant_fk" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_waived_by_tenant_fk" FOREIGN KEY ("tenant_id", "waived_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_ai_call_id_tenant_fk" FOREIGN KEY ("tenant_id", "ai_call_id") REFERENCES "ai_calls" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_duplicate_of_id_tenant_fk" FOREIGN KEY ("tenant_id", "duplicate_of_id") REFERENCES "documents" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_superseded_by_id_tenant_fk" FOREIGN KEY ("tenant_id", "superseded_by_id") REFERENCES "documents" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_verified_by_tenant_fk" FOREIGN KEY ("tenant_id", "verified_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_tenant_fk" FOREIGN KEY ("tenant_id", "uploaded_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_source_id_tenant_fk" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "knowledge_sources" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_ai_call_id_tenant_fk" FOREIGN KEY ("tenant_id", "ai_call_id") REFERENCES "ai_calls" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_connection_id_tenant_fk" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "connections" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "margin_rules" ADD CONSTRAINT "margin_rules_customer_id_tenant_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_confirmed_by_tenant_fk" FOREIGN KEY ("tenant_id", "confirmed_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_created_by_tenant_fk" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_source_approval_id_tenant_fk" FOREIGN KEY ("tenant_id", "source_approval_id") REFERENCES "approvals" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_connection_id_tenant_fk" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "connections" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_mailbox_id_tenant_fk" FOREIGN KEY ("tenant_id", "mailbox_id") REFERENCES "mailboxes" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_approval_id_tenant_fk" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "approvals" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_contact_id_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_tenant_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_parent_quote_id_tenant_fk" FOREIGN KEY ("tenant_id", "parent_quote_id") REFERENCES "quotes" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_request_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "request_message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_mapping_templates" ADD CONSTRAINT "rate_mapping_templates_carrier_id_tenant_fk" FOREIGN KEY ("tenant_id", "carrier_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_partner_id_tenant_fk" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_rate_request_id_tenant_fk" FOREIGN KEY ("tenant_id", "rate_request_id") REFERENCES "rate_requests" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_requests" ADD CONSTRAINT "rate_requests_quote_id_tenant_fk" FOREIGN KEY ("tenant_id", "quote_id") REFERENCES "quotes" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_partner_id_tenant_fk" FOREIGN KEY ("tenant_id", "partner_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_rate_request_id_tenant_fk" FOREIGN KEY ("tenant_id", "rate_request_id") REFERENCES "rate_requests" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_carrier_id_tenant_fk" FOREIGN KEY ("tenant_id", "carrier_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_mapping_template_id_tenant_fk" FOREIGN KEY ("tenant_id", "mapping_template_id") REFERENCES "rate_mapping_templates" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_uploaded_by_tenant_fk" FOREIGN KEY ("tenant_id", "uploaded_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_carrier_id_tenant_fk" FOREIGN KEY ("tenant_id", "carrier_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_rate_sheet_id_tenant_fk" FOREIGN KEY ("tenant_id", "rate_sheet_id") REFERENCES "rate_sheets" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_ai_call_id_tenant_fk" FOREIGN KEY ("tenant_id", "ai_call_id") REFERENCES "ai_calls" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_actor_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "actor_user_id") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipment_financials" ADD CONSTRAINT "shipment_financials_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_assigned_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "assigned_user_id") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_carrier_id_tenant_fk" FOREIGN KEY ("tenant_id", "carrier_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_consignee_id_tenant_fk" FOREIGN KEY ("tenant_id", "consignee_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_customer_id_tenant_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_partner_agent_id_tenant_fk" FOREIGN KEY ("tenant_id", "partner_agent_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_shipper_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipper_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_document_id_tenant_fk" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_tenant_fk" FOREIGN KEY ("tenant_id", "supplier_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD CONSTRAINT "tender_lanes_rate_id_tenant_fk" FOREIGN KEY ("tenant_id", "rate_id") REFERENCES "rates" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD CONSTRAINT "tender_lanes_tender_id_tenant_fk" FOREIGN KEY ("tenant_id", "tender_id") REFERENCES "tenders" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_customer_id_tenant_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_output_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "output_file_id") REFERENCES "files" ("tenant_id", "id");
