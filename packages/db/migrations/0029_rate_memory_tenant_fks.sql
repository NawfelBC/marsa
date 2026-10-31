-- M14: the composite tenant twins (0004) of the rate-memory foreign keys, so an import or an observation of
-- one tenant can never point at another tenant's connection, mailbox, file, user, organization, message or
-- rate, even through a bug.
CREATE UNIQUE INDEX "imports_tenant_id_id_key" ON "imports" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_connection_id_tenant_fk" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "connections" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_mailbox_id_tenant_fk" FOREIGN KEY ("tenant_id", "mailbox_id") REFERENCES "mailboxes" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_started_by_tenant_fk" FOREIGN KEY ("tenant_id", "started_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_organization_id_tenant_fk" FOREIGN KEY ("tenant_id", "organization_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_carrier_id_tenant_fk" FOREIGN KEY ("tenant_id", "carrier_id") REFERENCES "organizations" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_source_message_id_tenant_fk" FOREIGN KEY ("tenant_id", "source_message_id") REFERENCES "messages" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_source_file_id_tenant_fk" FOREIGN KEY ("tenant_id", "source_file_id") REFERENCES "files" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_confirmed_by_tenant_fk" FOREIGN KEY ("tenant_id", "confirmed_by") REFERENCES "users" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "rate_observations" ADD CONSTRAINT "rate_observations_confirmed_rate_id_tenant_fk" FOREIGN KEY ("tenant_id", "confirmed_rate_id") REFERENCES "rates" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_import_id_tenant_fk" FOREIGN KEY ("tenant_id", "import_id") REFERENCES "imports" ("tenant_id", "id");
