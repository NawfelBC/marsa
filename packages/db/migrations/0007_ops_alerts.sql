CREATE TABLE "ops_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"alert_key" text NOT NULL,
	"tenant_id" uuid,
	"severity" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"message" text NOT NULL,
	"value" text,
	"threshold" text,
	"link" text,
	"first_fired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_notified_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_alerts_key_unique" UNIQUE("key"),
	CONSTRAINT "ops_alerts_severity_check" CHECK ("ops_alerts"."severity" in ('warning', 'critical'))
);
--> statement-breakpoint
ALTER TABLE "ops_alerts" ADD CONSTRAINT "ops_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ops_alerts_active_idx" ON "ops_alerts" USING btree ("active","updated_at");