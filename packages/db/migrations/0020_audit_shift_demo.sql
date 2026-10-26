-- "Make it today" (09 §3.2) moves every timestamp of the demo tenant forward, its audit trail included.
-- The append-only rule gets one more narrow exception: with `marsa.allow_audit_shift = on`, a demo
-- tenant's row may change its created_at and nothing else. A real client's history stays untouchable.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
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
