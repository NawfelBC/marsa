CREATE TABLE "advisories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'reading' NOT NULL,
	"message_id" uuid,
	"file_id" uuid,
	"pasted_text" text,
	"carrier_name" text,
	"carrier_org_id" uuid,
	"title" text,
	"advisory_date" date,
	"effective_date" date,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"drafted_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advisories_source_check" CHECK ("advisories"."source" in ('email', 'upload', 'pasted', 'seed')),
	CONSTRAINT "advisories_status_check" CHECK ("advisories"."status" in ('reading', 'read', 'not_advisory', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_carrier_org_id_organizations_id_fk" FOREIGN KEY ("carrier_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advisories_tenant_idx" ON "advisories" USING btree ("tenant_id","created_at");--> statement-breakpoint
-- The tenant twins of the foreign keys (0004): an advisory only ever points at its own company's rows.
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "advisories" ADD CONSTRAINT "advisories_carrier_org_id_tenant_fk" FOREIGN KEY ("tenant_id", "carrier_org_id") REFERENCES "organizations" ("tenant_id", "id");
