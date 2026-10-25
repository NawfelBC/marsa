'use client';

import { Button } from '@marsa/ui';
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
    <form ref={form} action={action} className="m-cluster" style={{ gap: 6 }}>
      <label className="m-sr" htmlFor="ops-tenant">
        Tenant
      </label>
      <select
        id="ops-tenant"
        name="tenantId"
        className="m-select m-select--chip"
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
        <Button type="submit" variant="ghost">
          Apply
        </Button>
      </noscript>
    </form>
  );
}
