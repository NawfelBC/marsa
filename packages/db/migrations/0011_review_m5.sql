ALTER TABLE "messages" ADD COLUMN "ingest_notes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "shipment_events_message_uq" ON "shipment_events" USING btree ("tenant_id","message_id","shipment_id","kind") WHERE "shipment_events"."message_id" is not null;--> statement-breakpoint
-- One Marsa tenant per Microsoft directory (B52). Should a directory already be claimed twice, the
-- earliest connection keeps it and the later ones are disconnected: they must reconnect with a verified sign-in.
UPDATE "connections" SET "status" = 'error', "last_error" = 'This Microsoft 365 directory is connected to another Marsa account', "config" = "config" - 'directoryId'
WHERE "kind" = 'outlook' AND "config" ? 'directoryId' AND "id" NOT IN (
  SELECT DISTINCT ON ("config"->>'directoryId') "id" FROM "connections"
  WHERE "kind" = 'outlook' AND "config" ? 'directoryId'
  ORDER BY "config"->>'directoryId', "created_at", "id"
);--> statement-breakpoint
CREATE UNIQUE INDEX "connections_outlook_directory_uq" ON "connections" USING btree (("config"->>'directoryId')) WHERE "connections"."kind" = 'outlook' and "connections"."config" ? 'directoryId';