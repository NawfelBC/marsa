CREATE TABLE "whatsapp_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"question" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_confirmations" ADD CONSTRAINT "whatsapp_confirmations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_confirmations" ADD CONSTRAINT "whatsapp_confirmations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_confirmations" ADD CONSTRAINT "whatsapp_confirmations_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_confirmations_user_uq" ON "whatsapp_confirmations" USING btree ("tenant_id","user_id");--> statement-breakpoint
ALTER TABLE "whatsapp_confirmations" ADD CONSTRAINT "whatsapp_confirmations_user_id_tenant_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "whatsapp_confirmations" ADD CONSTRAINT "whatsapp_confirmations_approval_id_tenant_fk" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "approvals" ("tenant_id", "id");
