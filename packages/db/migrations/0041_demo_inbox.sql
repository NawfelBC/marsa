CREATE TABLE "demo_inboxes" (
	"alias" text PRIMARY KEY NOT NULL,
	"open_until" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"extra_addresses" text[] DEFAULT '{}' NOT NULL,
	"extra_domains" text[] DEFAULT '{}' NOT NULL,
	"hourly_cap" integer DEFAULT 30 NOT NULL,
	"guest_arrivals" timestamp with time zone[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crew_events" DROP CONSTRAINT "crew_events_type_check";--> statement-breakpoint
ALTER TABLE "crew_events" ADD CONSTRAINT "crew_events_type_check" CHECK ("crew_events"."type" in ('task.started', 'step', 'task.done', 'task.waiting_approval', 'task.failed', 'counter', 'catch', 'inbound'));