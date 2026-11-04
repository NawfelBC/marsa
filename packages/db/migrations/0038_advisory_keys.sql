ALTER TABLE "advisories" ADD COLUMN "request_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "advisories_message_uq" ON "advisories" USING btree ("tenant_id","message_id") WHERE "advisories"."message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "advisories_request_key_uq" ON "advisories" USING btree ("tenant_id","request_key") WHERE "advisories"."request_key" is not null;