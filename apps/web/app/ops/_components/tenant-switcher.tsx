'use client';

import { Button, Select } from '@marsa/ui/legacy';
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
      <Select
        id="ops-tenant"
        name="tenantId"
        className="m-select--chip"
        defaultValue={value ?? ''}
        onChange={() => form.current?.requestSubmit()}
        placeholder="All tenants"
        options={tenants.map((t) => ({ value: t.id, label: t.name }))}
      />
      <noscript>
        <Button type="submit" variant="ghost">
          Apply
        </Button>
      </noscript>
    </form>
  );
}
