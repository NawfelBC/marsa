CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"crew_role_key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"payload" jsonb NOT NULL,
	"original_payload" jsonb NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"subject_type" text,
	"subject_id" uuid,
	"shipment_id" uuid,
	"organization_id" uuid,
	"amount_minor" bigint,
	"currency" text,
	"required_role" text DEFAULT 'staff' NOT NULL,
	"assigned_department" text,
	"assigned_user_id" uuid,
	"confidence" real,
	"idempotency_key" text NOT NULL,
	"expires_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"decided_by_operator_id" uuid,
	"edited" boolean DEFAULT false NOT NULL,
	"executed_at" timestamp with time zone,
	"execution_result" jsonb,
	"execution_error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"trace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_role_key_check" CHECK ("approvals"."crew_role_key" in ('operations_coordinator', 'documentation_officer', 'shipment_controller', 'accounts_payable_officer', 'chief_of_staff', 'pricing_officer', 'procurement_officer', 'sales_coordinator', 'customer_service_officer', 'cost_controller', 'credit_controller', 'tender_analyst', 'knowledge_officer')),
	CONSTRAINT "approvals_kind_check" CHECK ("approvals"."kind" in ('send_quote', 'send_email', 'send_whatsapp', 'send_chase', 'send_followup', 'send_payment_reminder', 'send_rate_requests', 'post_supplier_invoice', 'resolve_mismatch', 'bill_unbilled_cost', 'submit_tender', 'link_message')),
	CONSTRAINT "approvals_priority_check" CHECK ("approvals"."priority" in ('urgent', 'high', 'normal', 'low')),
	CONSTRAINT "approvals_status_check" CHECK ("approvals"."status" in ('pending', 'approved', 'rejected', 'executing', 'executed', 'failed', 'expired', 'cancelled', 'copied')),
	CONSTRAINT "approvals_required_role_check" CHECK ("approvals"."required_role" in ('owner', 'manager', 'staff')),
	CONSTRAINT "approvals_department_check" CHECK ("approvals"."assigned_department" in ('operations', 'sales', 'finance', 'management'))
);
--> statement-breakpoint
CREATE TABLE "memory_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"crew_role_key" text NOT NULL,
	"prompt_key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"instruction" text,
	"scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"action" jsonb,
	"evidence" text,
	"source_approval_id" uuid,
	"created_by" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"use_count" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_items_role_key_check" CHECK ("memory_items"."crew_role_key" in ('operations_coordinator', 'documentation_officer', 'shipment_controller', 'accounts_payable_officer', 'chief_of_staff', 'pricing_officer', 'procurement_officer', 'sales_coordinator', 'customer_service_officer', 'cost_controller', 'credit_controller', 'tender_analyst', 'knowledge_officer')),
	CONSTRAINT "memory_items_kind_check" CHECK ("memory_items"."kind" in ('example', 'rule'))
);
--> statement-breakpoint
CREATE TABLE "outbound_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"message_id" uuid,
	"channel" text NOT NULL,
	"adapter" text NOT NULL,
	"external_id" text,
	"status" text NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_messages_channel_check" CHECK ("outbound_messages"."channel" in ('email', 'whatsapp')),
	CONSTRAINT "outbound_messages_status_check" CHECK ("outbound_messages"."status" in ('sent', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"page_count" integer,
	"source" text NOT NULL,
	"message_id" uuid,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_source_check" CHECK ("files"."source" in ('email_attachment', 'whatsapp', 'upload', 'generated'))
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"direction" text NOT NULL,
	"mailbox_id" uuid,
	"connection_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"internet_message_id" text,
	"thread_external_id" text,
	"thread_id" text,
	"from_address" text,
	"from_name" text,
	"to" text[] DEFAULT '{}'::text[] NOT NULL,
	"cc" text[] DEFAULT '{}'::text[] NOT NULL,
	"subject" text,
	"body_text" text,
	"body_html_sanitized" text,
	"language" text,
	"received_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"classification" text,
	"classification_confidence" real,
	"summary" text,
	"organization_id" uuid,
	"contact_id" uuid,
	"shipment_id" uuid,
	"link_method" text,
	"link_confidence" real,
	"status" text DEFAULT 'new' NOT NULL,
	"conversation_state" text,
	"processing_error" text,
	"raw_storage_key" text,
	"ai_call_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_channel_check" CHECK ("messages"."channel" in ('email', 'whatsapp')),
	CONSTRAINT "messages_direction_check" CHECK ("messages"."direction" in ('inbound', 'outbound')),
	CONSTRAINT "messages_language_check" CHECK ("messages"."language" in ('en', 'ar', 'mixed')),
	CONSTRAINT "messages_classification_check" CHECK ("messages"."classification" in ('quote_request', 'booking', 'shipment_update', 'document_submission', 'supplier_invoice', 'rate_reply', 'customer_query', 'complaint', 'payment', 'internal', 'marketing', 'other')),
	CONSTRAINT "messages_link_method_check" CHECK ("messages"."link_method" in ('reference_match', 'thread', 'ai', 'manual')),
	CONSTRAINT "messages_status_check" CHECK ("messages"."status" in ('new', 'processed', 'needs_review', 'ignored', 'failed')),
	CONSTRAINT "messages_conversation_check" CHECK ("messages"."conversation_state" in ('open', 'needs_review', 'handed_over', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"field" text,
	"result" text NOT NULL,
	"severity" text NOT NULL,
	"message" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"approval_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checks_kind_check" CHECK ("checks"."kind" in ('doc_crosscheck', 'invoice_arithmetic', 'invoice_vat', 'invoice_trn', 'invoice_duplicate', 'invoice_vs_expected_cost', 'invoice_currency', 'margin_floor', 'unbilled_cost', 'quote_rules')),
	CONSTRAINT "checks_subject_check" CHECK ("checks"."subject_type" in ('shipment', 'document', 'supplier_invoice', 'quote')),
	CONSTRAINT "checks_result_check" CHECK ("checks"."result" in ('pass', 'warn', 'fail')),
	CONSTRAINT "checks_severity_check" CHECK ("checks"."severity" in ('info', 'warn', 'crit')),
	CONSTRAINT "checks_status_check" CHECK ("checks"."status" in ('open', 'resolved', 'dismissed')),
	CONSTRAINT "checks_resolution_check" CHECK ("checks"."resolution" in ('corrected_document', 'accepted_difference', 'requested_amendment', 'false_positive'))
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"shipment_id" uuid,
	"message_id" uuid,
	"doc_type" text NOT NULL,
	"doc_type_confidence" real,
	"is_draft" boolean DEFAULT false NOT NULL,
	"page_start" integer,
	"page_end" integer,
	"status" text DEFAULT 'received' NOT NULL,
	"extracted" jsonb,
	"extraction_schema_version" integer,
	"overall_confidence" real,
	"duplicate_of_id" uuid,
	"superseded_by_id" uuid,
	"failure_reason" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"ai_call_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_file_range_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","file_id","page_start","page_end"),
	CONSTRAINT "documents_doc_type_check" CHECK ("documents"."doc_type" in ('bill_of_lading', 'sea_waybill', 'air_waybill', 'commercial_invoice', 'packing_list', 'certificate_of_origin', 'arrival_notice', 'delivery_order', 'supplier_invoice', 'customer_invoice', 'rate_sheet', 'tender', 'rate_reply', 'booking_confirmation', 'road_consignment_note', 'insurance_certificate', 'shipping_instructions', 'export_declaration', 'permit', 'other')),
	CONSTRAINT "documents_status_check" CHECK ("documents"."status" in ('received', 'extracting', 'extracted', 'needs_review', 'failed', 'verified'))
);
--> statement-breakpoint
CREATE TABLE "accounting_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"charge_code" text NOT NULL,
	"account_code" text NOT NULL,
	"tax_code" text
);
--> statement-breakpoint
CREATE TABLE "charge_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"organization_id" uuid,
	"normalized_description" text NOT NULL,
	"charge_code" text NOT NULL,
	"vat_category" text NOT NULL,
	"confidence" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "charge_codes_uq" UNIQUE NULLS NOT DISTINCT("tenant_id","source_kind","organization_id","normalized_description"),
	CONSTRAINT "charge_codes_vat_check" CHECK ("charge_codes"."vat_category" in ('standard', 'zero', 'exempt', 'out_of_scope'))
);
--> statement-breakpoint
CREATE TABLE "customer_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"shipment_id" uuid,
	"issue_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"balance_minor" bigint NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"last_reminder_at" timestamp with time zone,
	"reminder_count" integer DEFAULT 0 NOT NULL,
	"external_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_invoices_status_check" CHECK ("customer_invoices"."status" in ('open', 'partially_paid', 'paid', 'overdue', 'disputed', 'written_off'))
);
--> statement-breakpoint
CREATE TABLE "shipment_financials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"currency" text DEFAULT 'AED' NOT NULL,
	"cost_total_minor" bigint NOT NULL,
	"billed_total_minor" bigint NOT NULL,
	"margin_minor" bigint NOT NULL,
	"markup_percent" numeric(8, 2),
	"gross_margin_percent" numeric(8, 2),
	"unbilled_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid,
	"supplier_id" uuid,
	"invoice_number" text,
	"invoice_number_normalized" text,
	"invoice_date" date,
	"due_date" date,
	"currency" text NOT NULL,
	"subtotal_minor" bigint,
	"vat_minor" bigint,
	"total_minor" bigint,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"supplier_trn" text,
	"shipment_id" uuid,
	"quote_id" uuid,
	"status" text DEFAULT 'received' NOT NULL,
	"is_credit_note" boolean DEFAULT false NOT NULL,
	"received_at" timestamp with time zone,
	"posting_ref" text,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_invoices_status_check" CHECK ("supplier_invoices"."status" in ('received', 'checking', 'flagged', 'ready_to_post', 'pending_approval', 'posted', 'rejected', 'duplicate'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(768),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"grounded" boolean NOT NULL,
	"cited_chunk_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"ai_call_id" uuid,
	"helpful" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"file_id" uuid,
	"text_content" text,
	"organization_id" uuid,
	"status" text DEFAULT 'processing' NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_sources_kind_check" CHECK ("knowledge_sources"."kind" in ('sop', 'customer_rule', 'faq', 'email_thread', 'other')),
	CONSTRAINT "knowledge_sources_status_check" CHECK ("knowledge_sources"."status" in ('processing', 'ready', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"crew_role_key" text,
	"prompt_key" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"tier" text NOT NULL,
	"input" jsonb,
	"output_raw" text,
	"output_parsed" jsonb,
	"schema_valid" boolean DEFAULT false NOT NULL,
	"repair_attempted" boolean DEFAULT false NOT NULL,
	"error_kind" text,
	"error_message" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"cost_usd" numeric(10, 6),
	"latency_ms" integer,
	"confidence" real,
	"trace_id" text NOT NULL,
	"job_id" text,
	"subject_type" text,
	"subject_id" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"replay_of_id" uuid,
	"pinned" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_calls_tier_check" CHECK ("ai_calls"."tier" in ('fast', 'smart', 'embed')),
	CONSTRAINT "ai_calls_error_check" CHECK ("ai_calls"."error_kind" in ('timeout', 'rate_limited', 'safety_block', 'schema_invalid', 'provider_error', 'input_too_large', 'auth', 'budget_hold'))
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"actor_type" text NOT NULL,
	"actor_user_id" uuid,
	"actor_role_key" text,
	"action" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"summary" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ai_call_id" uuid,
	"trace_id" text NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_log_actor_check" CHECK ("audit_log"."actor_type" in ('user', 'crew', 'system', 'operator'))
);
--> statement-breakpoint
CREATE TABLE "error_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fingerprint" text NOT NULL,
	"tenant_id" uuid,
	"trace_id" text,
	"service" text NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "error_events_service_check" CHECK ("error_events"."service" in ('web', 'worker'))
);
--> statement-breakpoint
CREATE TABLE "error_groups" (
	"fingerprint" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "error_groups_status_check" CHECK ("error_groups"."status" in ('open', 'resolved', 'ignored'))
);
--> statement-breakpoint
CREATE TABLE "eval_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"suite" text NOT NULL,
	"prompt_key" text NOT NULL,
	"input_ref" jsonb NOT NULL,
	"expected" jsonb NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_from_ai_call_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"case_id" text NOT NULL,
	"passed" boolean NOT NULL,
	"score" numeric(6, 4),
	"field_results" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ai_call_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"suite" text NOT NULL,
	"provider" text NOT NULL,
	"model_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prompt_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"summary" jsonb
);
--> statement-breakpoint
CREATE TABLE "job_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"job_name" text NOT NULL,
	"job_id" text NOT NULL,
	"parent_job_id" text,
	"status" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"duration_ms" integer,
	"error" text,
	"note" text,
	"trace_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_events_status_check" CHECK ("job_events"."status" in ('started', 'succeeded', 'failed', 'retrying'))
);
--> statement-breakpoint
CREATE TABLE "request_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"trace_id" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"user_id" uuid,
	"status" integer NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"salutation" text,
	"email" text,
	"phone" text,
	"whatsapp_phone" text,
	"role_title" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"opted_out_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"kind" text NOT NULL,
	"roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"trn" text,
	"country" text,
	"city" text,
	"emails" text[] DEFAULT '{}'::text[] NOT NULL,
	"email_domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"phones" text[] DEFAULT '{}'::text[] NOT NULL,
	"whatsapp_phone" text,
	"payment_terms_days" integer,
	"credit_limit_minor" bigint,
	"preferred_language" text DEFAULT 'en' NOT NULL,
	"notes" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"tms_ref" text,
	"accounting_ref" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_kind_check" CHECK ("organizations"."kind" in ('customer', 'shipper', 'consignee', 'carrier', 'partner_agent', 'supplier', 'other')),
	CONSTRAINT "organizations_roles_check" CHECK ("organizations"."roles" <@ array['customer', 'shipper', 'consignee', 'carrier', 'partner_agent', 'supplier', 'other']::text[]),
	CONSTRAINT "organizations_language_check" CHECK ("organizations"."preferred_language" in ('en', 'ar'))
);
--> statement-breakpoint
CREATE TABLE "briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"for_date" date NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"content" jsonb NOT NULL,
	"text_rendered" text NOT NULL,
	"status" text DEFAULT 'composed' NOT NULL,
	"outbound_message_id" uuid,
	"message_id" uuid,
	"ai_call_id" uuid,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "briefs_status_check" CHECK ("briefs"."status" in ('composed', 'sent', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "metric_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"date" date NOT NULL,
	"metrics" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period_kind" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"metrics" jsonb NOT NULL,
	"narrative" jsonb,
	"ai_call_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_period_check" CHECK ("reports"."period_kind" in ('week', 'month'))
);
--> statement-breakpoint
CREATE TABLE "local_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"location_code" text NOT NULL,
	"mode" text NOT NULL,
	"direction" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"basis" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"min_charge_minor" bigint,
	"amount_by_container" jsonb,
	"currency" text NOT NULL,
	"vat_category" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "local_charges_mode_check" CHECK ("local_charges"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "local_charges_direction_check" CHECK ("local_charges"."direction" in ('import', 'export', 'cross_trade')),
	CONSTRAINT "local_charges_basis_check" CHECK ("local_charges"."basis" in ('per_shipment', 'per_container', 'per_kg', 'per_cbm', 'per_document')),
	CONSTRAINT "local_charges_vat_check" CHECK ("local_charges"."vat_category" in ('standard', 'zero', 'exempt', 'out_of_scope'))
);
--> statement-breakpoint
CREATE TABLE "margin_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"mode" text,
	"customer_id" uuid,
	"origin_code" text,
	"destination_code" text,
	"markup_type" text DEFAULT 'percent' NOT NULL,
	"markup_value" numeric(12, 4) NOT NULL,
	"min_margin_minor" bigint,
	"floor_percent" numeric(6, 2),
	"priority" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "margin_rules_scope_check" CHECK ("margin_rules"."scope" in ('default', 'mode', 'customer', 'lane')),
	CONSTRAINT "margin_rules_mode_check" CHECK ("margin_rules"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "margin_rules_markup_check" CHECK ("margin_rules"."markup_type" in ('percent', 'fixed'))
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid,
	"contact_id" uuid,
	"request_message_id" uuid,
	"mode" text,
	"direction" text,
	"origin_code" text,
	"origin_name" text,
	"destination_code" text,
	"destination_name" text,
	"cargo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extracted_evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"chargeable_weight_kg" numeric(12, 3),
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"selected_option_index" integer,
	"status" text DEFAULT 'extracting' NOT NULL,
	"currency" text DEFAULT 'AED' NOT NULL,
	"valid_until" date,
	"sent_at" timestamp with time zone,
	"request_received_at" timestamp with time zone,
	"first_reply_seconds" integer,
	"outcome_reason" text,
	"outcome_at" timestamp with time zone,
	"shipment_id" uuid,
	"followup_count" integer DEFAULT 0 NOT NULL,
	"last_followup_at" timestamp with time zone,
	"parent_quote_id" uuid,
	"source_channel" text DEFAULT 'email' NOT NULL,
	"handed_to_person_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_mode_check" CHECK ("quotes"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "quotes_direction_check" CHECK ("quotes"."direction" in ('import', 'export', 'cross_trade')),
	CONSTRAINT "quotes_status_check" CHECK ("quotes"."status" in ('extracting', 'pricing', 'needs_rates', 'draft', 'pending_approval', 'sent', 'won', 'lost', 'expired', 'cancelled')),
	CONSTRAINT "quotes_source_check" CHECK ("quotes"."source_channel" in ('email', 'whatsapp', 'manual', 'tender'))
);
--> statement-breakpoint
CREATE TABLE "rate_mapping_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"carrier_id" uuid,
	"header_signature" text,
	"mapping" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_request_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rate_request_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"message_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"chased_at" timestamp with time zone,
	CONSTRAINT "rate_request_recipients_status_check" CHECK ("rate_request_recipients"."status" in ('pending', 'replied', 'declined', 'no_reply'))
);
--> statement-breakpoint
CREATE TABLE "rate_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"quote_id" uuid,
	"lane" jsonb NOT NULL,
	"cargo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'drafted' NOT NULL,
	"deadline_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_requests_status_check" CHECK ("rate_requests"."status" in ('drafted', 'sent', 'partially_answered', 'answered', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "rate_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rate_request_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"message_id" uuid,
	"price_lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_minor" bigint,
	"currency" text,
	"valid_until" date,
	"transit_days" integer,
	"conditions" text,
	"confidence" real,
	"is_best" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"carrier_id" uuid,
	"name" text NOT NULL,
	"mode" text NOT NULL,
	"direction" text,
	"currency" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"file_id" uuid,
	"mapping_template_id" uuid,
	"status" text DEFAULT 'importing' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"route_count" integer DEFAULT 0 NOT NULL,
	"import_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_sheets_mode_check" CHECK ("rate_sheets"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "rate_sheets_direction_check" CHECK ("rate_sheets"."direction" in ('import', 'export', 'cross_trade')),
	CONSTRAINT "rate_sheets_status_check" CHECK ("rate_sheets"."status" in ('importing', 'active', 'expired', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rate_sheet_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"origin_code" text NOT NULL,
	"destination_code" text NOT NULL,
	"via_code" text,
	"carrier_id" uuid,
	"service" text DEFAULT 'direct' NOT NULL,
	"routing" text,
	"transit_days" integer,
	"unit" text NOT NULL,
	"breaks" jsonb NOT NULL,
	"min_charge_minor" bigint,
	"currency" text NOT NULL,
	"surcharges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rates_mode_check" CHECK ("rates"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "rates_unit_check" CHECK ("rates"."unit" in ('per_kg', 'per_cbm', 'per_wm', 'per_20', 'per_40', 'per_40hc', 'per_shipment'))
);
--> statement-breakpoint
CREATE TABLE "tender_lanes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"row_index" integer NOT NULL,
	"origin_text" text NOT NULL,
	"destination_text" text NOT NULL,
	"origin_code" text,
	"destination_code" text,
	"mode" text,
	"equipment" text,
	"volume" numeric(14, 3),
	"volume_unit" text,
	"sell_price_minor" bigint,
	"cost_price_minor" bigint,
	"currency" text,
	"source" text,
	"rate_id" uuid,
	"gap_reason" text,
	"edited" boolean DEFAULT false NOT NULL,
	"notes" text,
	CONSTRAINT "tender_lanes_mode_check" CHECK ("tender_lanes"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "tender_lanes_source_check" CHECK ("tender_lanes"."source" in ('rate_sheet', 'rate_request', 'manual', 'gap'))
);
--> statement-breakpoint
CREATE TABLE "tenders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"customer_id" uuid,
	"name" text NOT NULL,
	"file_id" uuid NOT NULL,
	"output_file_id" uuid,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"sheet_mapping" jsonb,
	"lane_count" integer DEFAULT 0 NOT NULL,
	"priced_count" integer DEFAULT 0 NOT NULL,
	"gap_count" integer DEFAULT 0 NOT NULL,
	"deadline_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenders_status_check" CHECK ("tenders"."status" in ('uploaded', 'parsing', 'mapping_review', 'pricing', 'review', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "document_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"also_accepts" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_draft" boolean,
	"label" text NOT NULL,
	"required_for_stage" text NOT NULL,
	"due_at" timestamp with time zone,
	"status" text DEFAULT 'missing' NOT NULL,
	"document_id" uuid,
	"last_chased_at" timestamp with time zone,
	"chase_count" integer DEFAULT 0 NOT NULL,
	"waived_by" uuid,
	"waived_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_requirements_doc_type_check" CHECK ("document_requirements"."doc_type" in ('bill_of_lading', 'sea_waybill', 'air_waybill', 'commercial_invoice', 'packing_list', 'certificate_of_origin', 'arrival_notice', 'delivery_order', 'supplier_invoice', 'customer_invoice', 'rate_sheet', 'tender', 'rate_reply', 'booking_confirmation', 'road_consignment_note', 'insurance_certificate', 'shipping_instructions', 'export_declaration', 'permit', 'other')),
	CONSTRAINT "document_requirements_stage_check" CHECK ("document_requirements"."required_for_stage" in ('quoted', 'booked', 'documents_pending', 'in_transit', 'arrived', 'customs', 'delivered', 'closed', 'cancelled')),
	CONSTRAINT "document_requirements_status_check" CHECK ("document_requirements"."status" in ('missing', 'received', 'verified', 'waived'))
);
--> statement-breakpoint
CREATE TABLE "shipment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"actor_type" text NOT NULL,
	"actor_user_id" uuid,
	"actor_role_key" text,
	"message_id" uuid,
	"document_id" uuid,
	"approval_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipment_events_kind_check" CHECK ("shipment_events"."kind" in ('created', 'email_linked', 'document_received', 'document_checked', 'mismatch_flagged', 'chase_drafted', 'chase_sent', 'stage_changed', 'quote_drafted', 'quote_sent', 'invoice_received', 'note', 'approval_decided', 'also_mentioned')),
	CONSTRAINT "shipment_events_actor_check" CHECK ("shipment_events"."actor_type" in ('user', 'crew', 'system', 'external'))
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"mode" text NOT NULL,
	"direction" text NOT NULL,
	"stage" text DEFAULT 'booked' NOT NULL,
	"status_flag" text DEFAULT 'ok' NOT NULL,
	"current_location" text,
	"customer_id" uuid,
	"shipper_id" uuid,
	"consignee_id" uuid,
	"carrier_id" uuid,
	"partner_agent_id" uuid,
	"origin_code" text,
	"origin_name" text,
	"destination_code" text,
	"destination_name" text,
	"via_code" text,
	"delivery_place" text,
	"booked_at" timestamp with time zone,
	"etd" timestamp with time zone,
	"eta" timestamp with time zone,
	"atd" timestamp with time zone,
	"ata" timestamp with time zone,
	"booking_no" text,
	"mbl_no" text,
	"hbl_no" text,
	"awb_no" text,
	"hawb_no" text,
	"containers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"refs_normalized" text[] DEFAULT '{}'::text[] NOT NULL,
	"pieces" integer,
	"package_type" text,
	"gross_weight_kg" numeric(12, 3),
	"volume_cbm" numeric(12, 3),
	"chargeable_weight_kg" numeric(12, 3),
	"commodity" text,
	"hs_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"incoterm" text,
	"is_hazardous" boolean DEFAULT false NOT NULL,
	"is_insured" boolean DEFAULT false NOT NULL,
	"is_regulated" boolean DEFAULT false NOT NULL,
	"we_booked_main_freight" boolean DEFAULT true NOT NULL,
	"assigned_user_id" uuid,
	"quote_id" uuid,
	"tms_ref" text,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_mode_check" CHECK ("shipments"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "shipments_direction_check" CHECK ("shipments"."direction" in ('import', 'export', 'cross_trade')),
	CONSTRAINT "shipments_stage_check" CHECK ("shipments"."stage" in ('quoted', 'booked', 'documents_pending', 'in_transit', 'arrived', 'customs', 'delivered', 'closed', 'cancelled')),
	CONSTRAINT "shipments_flag_check" CHECK ("shipments"."status_flag" in ('ok', 'attention', 'blocked'))
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'disconnected' NOT NULL,
	"display_name" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"credentials_encrypted" "bytea",
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connections_kind_check" CHECK ("connections"."kind" in ('outlook', 'gmail', 'whatsapp', 'zoho_books', 'tms_export', 'tms_mock', 'demo_email', 'whatsapp_simulator')),
	CONSTRAINT "connections_status_check" CHECK ("connections"."status" in ('connected', 'error', 'disconnected'))
);
--> statement-breakpoint
CREATE TABLE "locations" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"country" text NOT NULL,
	"kind" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"group_code" text,
	"iata" text,
	CONSTRAINT "locations_kind_check" CHECK ("locations"."kind" in ('port', 'airport', 'inland', 'border'))
);
--> statement-breakpoint
CREATE TABLE "login_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"ip" text,
	"succeeded" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"address" text NOT NULL,
	"purpose" text DEFAULT 'general' NOT NULL,
	"sync_cursor" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mailboxes_purpose_check" CHECK ("mailboxes"."purpose" in ('operations', 'quotes', 'accounts', 'general'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('approval_assigned', 'approval_failed', 'mention', 'crew_attention', 'escalation', 'system'))
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"job_key" text NOT NULL,
	"cron" text NOT NULL,
	"timezone" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sequences" (
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"next_value" bigint NOT NULL,
	CONSTRAINT "sequences_tenant_id_name_pk" PRIMARY KEY("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "tenant_crew" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"mode" text DEFAULT 'off' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_crew_role_check" CHECK ("tenant_crew"."role_key" in ('operations_coordinator', 'documentation_officer', 'shipment_controller', 'accounts_payable_officer', 'chief_of_staff', 'pricing_officer', 'procurement_officer', 'sales_coordinator', 'customer_service_officer', 'cost_controller', 'credit_controller', 'tender_analyst', 'knowledge_officer')),
	CONSTRAINT "tenant_crew_mode_check" CHECK ("tenant_crew"."mode" in ('off', 'draft_only', 'normal'))
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"legal_name" text,
	"country" text DEFAULT 'AE' NOT NULL,
	"timezone" text DEFAULT 'Asia/Dubai' NOT NULL,
	"currency" text DEFAULT 'AED' NOT NULL,
	"ref_prefix" text NOT NULL,
	"package" text DEFAULT 'core' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ai_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_package_check" CHECK ("tenants"."package" in ('core', 'growth', 'full'))
);
--> statement-breakpoint
CREATE TABLE "user_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tenant_id" uuid,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_tokens_purpose_check" CHECK ("user_tokens"."purpose" in ('invite', 'password_reset'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"department" text,
	"title" text,
	"password_hash" text,
	"entra_oid" text,
	"whatsapp_phone" text,
	"locale" text DEFAULT 'en' NOT NULL,
	"approval_limit_minor" bigint,
	"salutation" text,
	"session_version" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_role_check" CHECK ("users"."role" in ('owner', 'manager', 'staff', 'operator')),
	CONSTRAINT "users_department_check" CHECK ("users"."department" in ('operations', 'sales', 'finance', 'management')),
	CONSTRAINT "users_locale_check" CHECK ("users"."locale" in ('en', 'ar')),
	CONSTRAINT "users_operator_tenant_check" CHECK (("users"."role" = 'operator') = ("users"."tenant_id" is null))
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decided_by_operator_id_users_id_fk" FOREIGN KEY ("decided_by_operator_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_source_approval_id_approvals_id_fk" FOREIGN KEY ("source_approval_id") REFERENCES "public"."approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_items" ADD CONSTRAINT "memory_items_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_duplicate_of_id_documents_id_fk" FOREIGN KEY ("duplicate_of_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_superseded_by_id_documents_id_fk" FOREIGN KEY ("superseded_by_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting_mappings" ADD CONSTRAINT "accounting_mappings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charge_codes" ADD CONSTRAINT "charge_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "charge_codes" ADD CONSTRAINT "charge_codes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_customer_id_organizations_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_invoices" ADD CONSTRAINT "customer_invoices_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_financials" ADD CONSTRAINT "shipment_financials_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_financials" ADD CONSTRAINT "shipment_financials_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_supplier_id_organizations_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoices" ADD CONSTRAINT "supplier_invoices_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_source_id_knowledge_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."knowledge_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_questions" ADD CONSTRAINT "knowledge_questions_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_replay_of_id_ai_calls_id_fk" FOREIGN KEY ("replay_of_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_events" ADD CONSTRAINT "error_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_created_from_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("created_from_ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_results" ADD CONSTRAINT "eval_results_run_id_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_results" ADD CONSTRAINT "eval_results_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_events" ADD CONSTRAINT "job_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_log" ADD CONSTRAINT "request_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_log" ADD CONSTRAINT "request_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_outbound_message_id_outbound_messages_id_fk" FOREIGN KEY ("outbound_message_id") REFERENCES "public"."outbound_messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_snapshots" ADD CONSTRAINT "metric_snapshots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_ai_call_id_ai_calls_id_fk" FOREIGN KEY ("ai_call_id") REFERENCES "public"."ai_calls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "local_charges" ADD CONSTRAINT "local_charges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "margin_rules" ADD CONSTRAINT "margin_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "margin_rules" ADD CONSTRAINT "margin_rules_customer_id_organizations_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_organizations_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_request_message_id_messages_id_fk" FOREIGN KEY ("request_message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_parent_quote_id_quotes_id_fk" FOREIGN KEY ("parent_quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_mapping_templates" ADD CONSTRAINT "rate_mapping_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_mapping_templates" ADD CONSTRAINT "rate_mapping_templates_carrier_id_organizations_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_rate_request_id_rate_requests_id_fk" FOREIGN KEY ("rate_request_id") REFERENCES "public"."rate_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_partner_id_organizations_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_request_recipients" ADD CONSTRAINT "rate_request_recipients_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_requests" ADD CONSTRAINT "rate_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_requests" ADD CONSTRAINT "rate_requests_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_rate_request_id_rate_requests_id_fk" FOREIGN KEY ("rate_request_id") REFERENCES "public"."rate_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_partner_id_organizations_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_responses" ADD CONSTRAINT "rate_responses_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_carrier_id_organizations_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_mapping_template_id_rate_mapping_templates_id_fk" FOREIGN KEY ("mapping_template_id") REFERENCES "public"."rate_mapping_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD CONSTRAINT "rate_sheets_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_rate_sheet_id_rate_sheets_id_fk" FOREIGN KEY ("rate_sheet_id") REFERENCES "public"."rate_sheets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rates" ADD CONSTRAINT "rates_carrier_id_organizations_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD CONSTRAINT "tender_lanes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD CONSTRAINT "tender_lanes_tender_id_tenders_id_fk" FOREIGN KEY ("tender_id") REFERENCES "public"."tenders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tender_lanes" ADD CONSTRAINT "tender_lanes_rate_id_rates_id_fk" FOREIGN KEY ("rate_id") REFERENCES "public"."rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_customer_id_organizations_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_output_file_id_files_id_fk" FOREIGN KEY ("output_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_waived_by_users_id_fk" FOREIGN KEY ("waived_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_customer_id_organizations_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_shipper_id_organizations_id_fk" FOREIGN KEY ("shipper_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_consignee_id_organizations_id_fk" FOREIGN KEY ("consignee_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_carrier_id_organizations_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_partner_agent_id_organizations_id_fk" FOREIGN KEY ("partner_agent_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_crew" ADD CONSTRAINT "tenant_crew_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_idempotency_live_uq" ON "approvals" USING btree ("tenant_id","idempotency_key") WHERE "approvals"."status" in ('pending', 'approved', 'executing');--> statement-breakpoint
CREATE INDEX "approvals_queue_idx" ON "approvals" USING btree ("tenant_id","status","priority","created_at");--> statement-breakpoint
CREATE INDEX "approvals_shipment_idx" ON "approvals" USING btree ("tenant_id","shipment_id");--> statement-breakpoint
CREATE INDEX "approvals_decided_idx" ON "approvals" USING btree ("tenant_id","decided_at");--> statement-breakpoint
CREATE INDEX "memory_items_lookup_idx" ON "memory_items" USING btree ("tenant_id","prompt_key","kind","active");--> statement-breakpoint
CREATE INDEX "outbound_messages_approval_idx" ON "outbound_messages" USING btree ("tenant_id","approval_id");--> statement-breakpoint
CREATE UNIQUE INDEX "files_storage_key_uq" ON "files" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "files_sha_idx" ON "files" USING btree ("tenant_id","sha256");--> statement-breakpoint
CREATE INDEX "files_message_idx" ON "files" USING btree ("tenant_id","message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_external_uq" ON "messages" USING btree ("tenant_id","connection_id","external_id");--> statement-breakpoint
CREATE INDEX "messages_tenant_received_idx" ON "messages" USING btree ("tenant_id","received_at");--> statement-breakpoint
CREATE INDEX "messages_shipment_idx" ON "messages" USING btree ("tenant_id","shipment_id");--> statement-breakpoint
CREATE INDEX "messages_thread_idx" ON "messages" USING btree ("tenant_id","thread_id");--> statement-breakpoint
CREATE INDEX "messages_status_idx" ON "messages" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "messages_subject_trgm" ON "messages" USING gin ("subject" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "checks_subject_idx" ON "checks" USING btree ("tenant_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "checks_kind_idx" ON "checks" USING btree ("tenant_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "checks_open_idx" ON "checks" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "documents_shipment_idx" ON "documents" USING btree ("tenant_id","shipment_id","doc_type");--> statement-breakpoint
CREATE INDEX "documents_status_idx" ON "documents" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "accounting_mappings_uq" ON "accounting_mappings" USING btree ("tenant_id","charge_code");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_invoices_number_uq" ON "customer_invoices" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "customer_invoices_customer_idx" ON "customer_invoices" USING btree ("tenant_id","customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "shipment_financials_shipment_uq" ON "shipment_financials" USING btree ("tenant_id","shipment_id");--> statement-breakpoint
CREATE INDEX "supplier_invoices_status_idx" ON "supplier_invoices" USING btree ("tenant_id","status","received_at");--> statement-breakpoint
CREATE INDEX "supplier_invoices_supplier_idx" ON "supplier_invoices" USING btree ("tenant_id","supplier_id","invoice_number_normalized");--> statement-breakpoint
CREATE INDEX "supplier_invoices_number_trgm" ON "supplier_invoices" USING gin ("invoice_number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "knowledge_chunks_source_idx" ON "knowledge_chunks" USING btree ("tenant_id","source_id");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_embedding_hnsw" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "knowledge_questions_tenant_idx" ON "knowledge_questions" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "knowledge_sources_tenant_idx" ON "knowledge_sources" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "ai_calls_tenant_created_idx" ON "ai_calls" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_calls_trace_idx" ON "ai_calls" USING btree ("trace_id");--> statement-breakpoint
CREATE INDEX "ai_calls_prompt_idx" ON "ai_calls" USING btree ("prompt_key","created_at");--> statement-breakpoint
CREATE INDEX "ai_calls_subject_idx" ON "ai_calls" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "audit_log_tenant_created_idx" ON "audit_log" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_tenant_action_idx" ON "audit_log" USING btree ("tenant_id","actor_type","action","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_subject_idx" ON "audit_log" USING btree ("tenant_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "audit_log_trace_idx" ON "audit_log" USING btree ("trace_id");--> statement-breakpoint
CREATE INDEX "error_events_fingerprint_idx" ON "error_events" USING btree ("fingerprint","created_at");--> statement-breakpoint
CREATE INDEX "error_events_created_idx" ON "error_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "eval_cases_suite_idx" ON "eval_cases" USING btree ("suite");--> statement-breakpoint
CREATE INDEX "eval_results_run_idx" ON "eval_results" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "eval_runs_suite_idx" ON "eval_runs" USING btree ("suite","started_at");--> statement-breakpoint
CREATE INDEX "job_events_tenant_created_idx" ON "job_events" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "job_events_trace_idx" ON "job_events" USING btree ("trace_id");--> statement-breakpoint
CREATE INDEX "job_events_job_idx" ON "job_events" USING btree ("job_name","status","created_at");--> statement-breakpoint
CREATE INDEX "request_log_trace_idx" ON "request_log" USING btree ("trace_id");--> statement-breakpoint
CREATE INDEX "request_log_created_idx" ON "request_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "contacts_org_idx" ON "contacts" USING btree ("tenant_id","organization_id");--> statement-breakpoint
CREATE INDEX "contacts_email_idx" ON "contacts" USING btree ("tenant_id",lower("email"));--> statement-breakpoint
CREATE INDEX "contacts_whatsapp_idx" ON "contacts" USING btree ("tenant_id","whatsapp_phone");--> statement-breakpoint
CREATE INDEX "organizations_tenant_kind_idx" ON "organizations" USING btree ("tenant_id","kind");--> statement-breakpoint
CREATE INDEX "organizations_name_trgm" ON "organizations" USING gin ("name_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "organizations_domains_idx" ON "organizations" USING gin ("email_domains");--> statement-breakpoint
CREATE INDEX "organizations_trn_idx" ON "organizations" USING btree ("tenant_id","trn");--> statement-breakpoint
CREATE UNIQUE INDEX "briefs_once_uq" ON "briefs" USING btree ("tenant_id","for_date","recipient_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "metric_snapshots_uq" ON "metric_snapshots" USING btree ("tenant_id","date");--> statement-breakpoint
CREATE INDEX "metric_snapshots_idx" ON "metric_snapshots" USING btree ("tenant_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "reports_period_uq" ON "reports" USING btree ("tenant_id","period_kind","period_start");--> statement-breakpoint
CREATE INDEX "local_charges_lookup_idx" ON "local_charges" USING btree ("tenant_id","location_code","mode","direction");--> statement-breakpoint
CREATE INDEX "margin_rules_tenant_idx" ON "margin_rules" USING btree ("tenant_id","scope");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_number_uq" ON "quotes" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "quotes_status_idx" ON "quotes" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "quotes_customer_idx" ON "quotes" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE INDEX "quotes_number_trgm" ON "quotes" USING gin ("number" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "rate_request_recipients_uq" ON "rate_request_recipients" USING btree ("tenant_id","rate_request_id","partner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rate_requests_ref_uq" ON "rate_requests" USING btree ("tenant_id","ref");--> statement-breakpoint
CREATE INDEX "rate_responses_request_idx" ON "rate_responses" USING btree ("tenant_id","rate_request_id");--> statement-breakpoint
CREATE INDEX "rate_sheets_tenant_idx" ON "rate_sheets" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "rates_lane_idx" ON "rates" USING btree ("tenant_id","mode","origin_code","destination_code");--> statement-breakpoint
CREATE INDEX "rates_sheet_idx" ON "rates" USING btree ("tenant_id","rate_sheet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tender_lanes_row_uq" ON "tender_lanes" USING btree ("tenant_id","tender_id","row_index");--> statement-breakpoint
CREATE INDEX "tenders_tenant_idx" ON "tenders" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "document_requirements_shipment_idx" ON "document_requirements" USING btree ("tenant_id","shipment_id");--> statement-breakpoint
CREATE INDEX "document_requirements_status_idx" ON "document_requirements" USING btree ("tenant_id","status","due_at");--> statement-breakpoint
CREATE INDEX "shipment_events_shipment_idx" ON "shipment_events" USING btree ("tenant_id","shipment_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shipments_ref_uq" ON "shipments" USING btree ("tenant_id","ref");--> statement-breakpoint
CREATE INDEX "shipments_stage_idx" ON "shipments" USING btree ("tenant_id","stage");--> statement-breakpoint
CREATE INDEX "shipments_flag_idx" ON "shipments" USING btree ("tenant_id","status_flag");--> statement-breakpoint
CREATE INDEX "shipments_customer_idx" ON "shipments" USING btree ("tenant_id","customer_id");--> statement-breakpoint
CREATE INDEX "shipments_eta_idx" ON "shipments" USING btree ("tenant_id","eta");--> statement-breakpoint
CREATE INDEX "shipments_etd_idx" ON "shipments" USING btree ("tenant_id","etd");--> statement-breakpoint
CREATE INDEX "shipments_refs_idx" ON "shipments" USING gin ("refs_normalized");--> statement-breakpoint
CREATE INDEX "shipments_ref_trgm" ON "shipments" USING gin ("ref" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "connections_tenant_idx" ON "connections" USING btree ("tenant_id","kind");--> statement-breakpoint
CREATE INDEX "locations_name_trgm" ON "locations" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "login_attempts_email_idx" ON "login_attempts" USING btree (lower("email"),"created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mailboxes_address_uq" ON "mailboxes" USING btree ("tenant_id",lower("address"));--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "schedules_uq" ON "schedules" USING btree ("tenant_id","job_key");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_crew_uq" ON "tenant_crew" USING btree ("tenant_id","role_key");--> statement-breakpoint
CREATE UNIQUE INDEX "tenants_slug_uq" ON "tenants" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "user_tokens_hash_uq" ON "user_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "user_tokens_user_idx" ON "user_tokens" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "users_tenant_idx" ON "users" USING btree ("tenant_id");