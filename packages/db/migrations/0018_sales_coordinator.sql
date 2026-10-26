CREATE TABLE "checkin_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"per_month" numeric(6, 2) NOT NULL,
	"usually" text NOT NULL,
	"usual_lane" text,
	"last_shipment_at" timestamp with time zone NOT NULL,
	"days_since_last" integer NOT NULL,
	"lost_volume" text NOT NULL,
	"draft" jsonb NOT NULL,
	"status" text DEFAULT 'suggested' NOT NULL,
	"snoozed_until" timestamp with time zone,
	"approval_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkin_suggestions_status_check" CHECK ("checkin_suggestions"."status" in ('suggested', 'reviewed', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "followup_snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "suggested_outcome" jsonb;--> statement-breakpoint
ALTER TABLE "checkin_suggestions" ADD CONSTRAINT "checkin_suggestions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkin_suggestions" ADD CONSTRAINT "checkin_suggestions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkin_suggestions" ADD CONSTRAINT "checkin_suggestions_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checkin_suggestions_org_idx" ON "checkin_suggestions" USING btree ("tenant_id","organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "checkin_suggestions_open_uq" ON "checkin_suggestions" USING btree ("tenant_id","organization_id") WHERE "checkin_suggestions"."status" = 'suggested';--> statement-breakpoint
ALTER TABLE "checkin_suggestions" ADD CONSTRAINT "checkin_suggestions_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "checkin_suggestions" ADD CONSTRAINT "checkin_suggestions_approval_id_tenant_fk" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "approvals" ("tenant_id", "id");
