CREATE TABLE "crew_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"type" text NOT NULL,
	"role_key" text,
	"task_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crew_events_type_check" CHECK ("crew_events"."type" in ('task.started', 'step', 'task.done', 'task.waiting_approval', 'task.failed', 'counter', 'catch'))
);
--> statement-breakpoint
CREATE TABLE "crew_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"href" text,
	"status" text DEFAULT 'running' NOT NULL,
	"planned" integer DEFAULT 1 NOT NULL,
	"summary" text,
	"approval_id" uuid,
	"trace_id" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crew_tasks_status_check" CHECK ("crew_tasks"."status" in ('running', 'done', 'waiting_approval', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "task_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"label" text NOT NULL,
	"stage" text NOT NULL,
	"refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crew_events" ADD CONSTRAINT "crew_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew_tasks" ADD CONSTRAINT "crew_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_steps" ADD CONSTRAINT "task_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_steps" ADD CONSTRAINT "task_steps_task_id_crew_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."crew_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crew_events_tenant_idx" ON "crew_events" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE INDEX "crew_events_created_idx" ON "crew_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "crew_tasks_role_idx" ON "crew_tasks" USING btree ("tenant_id","role_key","started_at");--> statement-breakpoint
CREATE INDEX "crew_tasks_subject_idx" ON "crew_tasks" USING btree ("tenant_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "crew_tasks_approval_idx" ON "crew_tasks" USING btree ("tenant_id","approval_id");--> statement-breakpoint
CREATE INDEX "crew_tasks_finished_idx" ON "crew_tasks" USING btree ("tenant_id","finished_at");--> statement-breakpoint
CREATE UNIQUE INDEX "task_steps_seq_uq" ON "task_steps" USING btree ("task_id","seq");--> statement-breakpoint
CREATE INDEX "task_steps_tenant_idx" ON "task_steps" USING btree ("tenant_id");--> statement-breakpoint
-- Tenant integrity (0004): a step can only belong to a task of its own tenant.
CREATE UNIQUE INDEX "crew_tasks_tenant_id_id_key" ON "crew_tasks" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "task_steps" ADD CONSTRAINT "task_steps_task_id_tenant_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crew_tasks" ("tenant_id", "id");--> statement-breakpoint
-- The live stream fans out to every web instance (FEATURES-WOW §0.1): NOTIFY is sent at commit, so a
-- listener only hears about rows it can read. The payload names the tenant and the row, never content.
CREATE OR REPLACE FUNCTION crew_events_notify() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('crew_events', json_build_object('t', NEW.tenant_id, 'id', NEW.id)::text);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER crew_events_notify AFTER INSERT ON crew_events FOR EACH ROW EXECUTE FUNCTION crew_events_notify();
