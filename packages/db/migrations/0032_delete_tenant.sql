-- "Delete company" (/ops, B224): a third narrow exception to the append-only audit log. A transaction that
-- names one tenant in `marsa.delete_tenant` may delete that tenant's audit rows, and no other's. Without
-- the setting a real client's history stays untouchable, as before (B18, B23).
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
    AND OLD.tenant_id IS NOT NULL
    AND current_setting('marsa.delete_tenant', true) = OLD.tenant_id::text THEN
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
