'use client';

import { useRef } from 'react';

// "All tenants" or one: submits as soon as the operator picks, and works without JavaScript through the
// button.
export function TenantSwitcher({
  tenants,
  value,
  action,
}: {
  tenants: Array<{ id: string; name: string }>;
  value: string | null;
  action: (formData: FormData) => Promise<void>;
}) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="side-select">
      <label className="sr-only" htmlFor="ops-tenant">
        Tenant
      </label>
      <select
        id="ops-tenant"
        name="tenantId"
        defaultValue={value ?? ''}
        onChange={() => form.current?.requestSubmit()}
      >
        <option value="">All tenants</option>
        {tenants.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="btn btn-ghost btn-sm">
          Apply
        </button>
      </noscript>
    </form>
  );
}
