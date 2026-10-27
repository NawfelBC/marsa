CREATE TABLE "forwarding_mailbox_state" (
	"account" text PRIMARY KEY NOT NULL,
	"uid_validity" text,
	"last_uid" bigint DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "forwarding_rejections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account" text NOT NULL,
	"uid" bigint NOT NULL,
	"uid_validity" text NOT NULL,
	"reason" text NOT NULL,
	"detail" text,
	"from_address" text,
	"subject" text,
	"alias" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connections" DROP CONSTRAINT "connections_kind_check";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "forwarded_by_address" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "forwarded_by_name" text;--> statement-breakpoint
CREATE UNIQUE INDEX "forwarding_rejections_uid_uq" ON "forwarding_rejections" USING btree ("account","uid_validity","uid");--> statement-breakpoint
CREATE INDEX "forwarding_rejections_created_idx" ON "forwarding_rejections" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_forwarding_address_uq" ON "connections" USING btree (lower("config"->>'address')) WHERE "connections"."kind" = 'forwarding';--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_kind_check" CHECK ("connections"."kind" in ('outlook', 'gmail', 'whatsapp', 'zoho_books', 'tms_export', 'tms_mock', 'demo_email', 'whatsapp_simulator', 'forwarding'));