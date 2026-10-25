-- The demo-reset escape hatch (0003) is narrowed to demo tenants: even with
-- `marsa.allow_audit_delete = on`, only rows of a tenant marked is_demo can be deleted. A real client's
-- history can never be removed, whatever a session sets.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
    AND current_setting('marsa.allow_audit_delete', true) = 'on'
    AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id AND is_demo) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_log is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
