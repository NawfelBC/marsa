CREATE TABLE "free_time_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"container_number" text NOT NULL,
	"clock" text NOT NULL,
	"threshold" integer NOT NULL,
	"approval_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_time_alerts_clock_check" CHECK ("free_time_alerts"."clock" in ('demurrage', 'detention'))
);
--> statement-breakpoint
CREATE TABLE "transport_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"container_number" text,
	"kind" text NOT NULL,
	"classifier" text NOT NULL,
	"event_at" timestamp with time zone NOT NULL,
	"date_only" boolean DEFAULT false NOT NULL,
	"location_code" text,
	"location_name" text,
	"vessel" text,
	"voyage" text,
	"flight" text,
	"source" text NOT NULL,
	"message_id" uuid,
	"document_id" uuid,
	"evidence" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"dedup_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transport_events_kind_check" CHECK ("transport_events"."kind" in ('booked', 'gate_in', 'loaded', 'departed', 'transhipped', 'arrived', 'discharged', 'released', 'gate_out', 'delivered', 'empty_returned')),
	CONSTRAINT "transport_events_classifier_check" CHECK ("transport_events"."classifier" in ('actual', 'estimated', 'planned')),
	CONSTRAINT "transport_events_source_check" CHECK ("transport_events"."source" in ('carrier_email', 'airline_email', 'road_email', 'arrival_notice', 'delivery_order'))
);
--> statement-breakpoint
ALTER TABLE "shipment_events" DROP CONSTRAINT "shipment_events_kind_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_check";--> statement-breakpoint
ALTER TABLE "free_time_alerts" ADD CONSTRAINT "free_time_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_time_alerts" ADD CONSTRAINT "free_time_alerts_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "free_time_alerts_uq" ON "free_time_alerts" USING btree ("tenant_id","shipment_id","container_number","clock","threshold");--> statement-breakpoint
CREATE UNIQUE INDEX "transport_events_dedup_uq" ON "transport_events" USING btree ("tenant_id","dedup_key");--> statement-breakpoint
CREATE INDEX "transport_events_shipment_idx" ON "transport_events" USING btree ("tenant_id","shipment_id","event_at");--> statement-breakpoint
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_kind_check" CHECK ("shipment_events"."kind" in ('created', 'email_linked', 'document_received', 'document_checked', 'mismatch_flagged', 'chase_drafted', 'chase_sent', 'stage_changed', 'quote_drafted', 'quote_sent', 'invoice_received', 'note', 'approval_decided', 'also_mentioned', 'transport_milestone'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('approval_assigned', 'approval_failed', 'mention', 'crew_attention', 'escalation', 'system', 'free_time'));--> statement-breakpoint
-- Tenant integrity (0004): a milestone or an alert can only point at rows of its own tenant.
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "transport_events" ADD CONSTRAINT "transport_events_document_id_tenant_fk" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "free_time_alerts" ADD CONSTRAINT "free_time_alerts_shipment_id_tenant_fk" FOREIGN KEY ("tenant_id", "shipment_id") REFERENCES "shipments" ("tenant_id", "id");
