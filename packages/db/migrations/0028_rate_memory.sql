CREATE TABLE "imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"connection_id" uuid NOT NULL,
	"mailbox_id" uuid,
	"file_id" uuid,
	"filename" text,
	"days" integer NOT NULL,
	"cursor" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"messages_read" integer DEFAULT 0 NOT NULL,
	"messages_stored" integer DEFAULT 0 NOT NULL,
	"rates_observed" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "imports_source_check" CHECK ("imports"."source" in ('outlook', 'gmail', 'upload')),
	CONSTRAINT "imports_status_check" CHECK ("imports"."status" in ('running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "rate_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"mode" text NOT NULL,
	"origin_code" text,
	"origin_text" text NOT NULL,
	"destination_code" text,
	"destination_text" text NOT NULL,
	"via_code" text,
	"unit" text NOT NULL,
	"price_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"surcharges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"min_charge_minor" bigint,
	"transit_days" integer,
	"valid_from" date,
	"valid_to" date,
	"equipment" text,
	"organization_id" uuid,
	"carrier_id" uuid,
	"observed_at" timestamp with time zone NOT NULL,
	"source_message_id" uuid NOT NULL,
	"source_file_id" uuid,
	"source_kind" text NOT NULL,
	"evidence" jsonb DEFAULT '{"fields":{}}'::jsonb NOT NULL,
	"confidence" real NOT NULL,
	"status" text DEFAULT 'observed' NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"confirmed_rate_id" uuid,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_observations_kind_check" CHECK ("rate_observations"."kind" in ('sold', 'bought')),
	CONSTRAINT "rate_observations_mode_check" CHECK ("rate_observations"."mode" in ('sea_fcl', 'sea_lcl', 'air', 'road')),
	CONSTRAINT "rate_observations_unit_check" CHECK ("rate_observations"."unit" in ('per_kg', 'per_cbm', 'per_wm', 'per_20', 'per_40', 'per_40hc', 'per_shipment')),
	CONSTRAINT "rate_observations_source_kind_check" CHECK ("rate_observations"."source_kind" in ('sent_quote_email', 'sent_quote_attachment', 'partner_reply', 'carrier_offer', 'rate_sheet_attachment')),
	CONSTRAINT "rate_observations_status_check" CHECK ("rate_observations"."status" in ('observed', 'confirmed', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_classification_check";--> statement-breakpoint
ALTER TABLE "connections" DROP CONSTRAINT "connections_kind_check";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "source" text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "rate_sheets" ADD COLUMN "system_key" text;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_carrier_id_organizations_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_source_message_id_messages_id_fk" FOREIGN KEY ("source_message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_source_file_id_files_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_confirmed_rate_id_rates_id_fk" FOREIGN KEY ("confirmed_rate_id") REFERENCES "public"."rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "imports_tenant_idx" ON "imports" USING btree ("tenant_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rate_observations_dedupe_uq" ON "rate_observations" USING btree ("tenant_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "rate_observations_lane_idx" ON "rate_observations" USING btree ("tenant_id","mode","origin_code","destination_code");--> statement-breakpoint
CREATE INDEX "rate_observations_observed_idx" ON "rate_observations" USING btree ("tenant_id","observed_at");--> statement-breakpoint
CREATE INDEX "rate_observations_message_idx" ON "rate_observations" USING btree ("tenant_id","source_message_id");--> statement-breakpoint
CREATE INDEX "rate_observations_search_trgm" ON "rate_observations" USING gin (("origin_text" || ' ' || "destination_text") gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_import_id_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_source_idx" ON "messages" USING btree ("tenant_id","source");--> statement-breakpoint
CREATE INDEX "messages_import_idx" ON "messages" USING btree ("tenant_id","import_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rate_sheets_system_key_uq" ON "rate_sheets" USING btree ("tenant_id","system_key") WHERE "rate_sheets"."system_key" is not null;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_source_check" CHECK ("messages"."source" in ('live', 'history', 'upload'));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_classification_check" CHECK ("messages"."classification" in ('quote_request', 'booking', 'shipment_update', 'document_submission', 'supplier_invoice', 'rate_reply', 'customer_query', 'complaint', 'payment', 'internal', 'marketing', 'other', 'quote_sent'));--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_kind_check" CHECK ("connections"."kind" in ('outlook', 'gmail', 'whatsapp', 'zoho_books', 'tms_export', 'tms_mock', 'demo_email', 'whatsapp_simulator', 'forwarding', 'mail_import'));