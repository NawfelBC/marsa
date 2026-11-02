ALTER TABLE "tenants" ADD COLUMN "deletion_scheduled_at" timestamp with time zone;--> statement-breakpoint
-- "Delete company" waits 7 days (B225), and the database holds the rule, not the app: the app's role cannot
-- change triggers (B88), so no bug, script or stray statement in the app can delete a company that was not
-- scheduled a week earlier.
-- 1. The scheduled moment is the database's own clock: the app cannot backdate it. Cancelling clears it.
--    A real company never becomes a demo company (demo companies may be deleted at once).
CREATE OR REPLACE FUNCTION tenants_deletion_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deletion_scheduled_at IS NOT NULL
    AND (TG_OP = 'INSERT' OR OLD.deletion_scheduled_at IS DISTINCT FROM NEW.deletion_scheduled_at) THEN
    NEW.deletion_scheduled_at := now();
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.is_demo AND NOT OLD.is_demo THEN
    RAISE EXCEPTION 'a real company cannot become a demo company' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER tenants_deletion_guard BEFORE INSERT OR UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION tenants_deletion_guard();--> statement-breakpoint
-- 2. A company row is deleted only when it is a demo company or was scheduled at least 7 days ago.
CREATE OR REPLACE FUNCTION tenants_delete_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.is_demo OR OLD.deletion_scheduled_at <= now() - interval '7 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'company % is not due for deletion (scheduled 7 days before)', OLD.id
    USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
CREATE TRIGGER tenants_delete_guard BEFORE DELETE ON tenants
  FOR EACH ROW EXECUTE FUNCTION tenants_delete_guard();--> statement-breakpoint
-- 3. The audit trail of a real company opens only for its due deletion (0032 asked only for its name).
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
    AND OLD.tenant_id IS NOT NULL
    AND current_setting('marsa.delete_tenant', true) = OLD.tenant_id::text
    AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id
                AND deletion_scheduled_at <= now() - interval '7 days') THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE'
    AND current_setting('marsa.allow_audit_delete', true) = 'on'
    AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id AND is_demo) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE'
    AND current_setting('marsa.allow_audit_shift', true) = 'on'
    AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id AND is_demo)
    AND (to_jsonb(NEW) - 'created_at') = (to_jsonb(OLD) - 'created_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_log is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
