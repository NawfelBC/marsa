import { asOperator, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Card, Chip, DataTable, PageHead } from '@marsa/ui';
import type { Metadata } from 'next';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

export const metadata: Metadata = { title: 'Tenants' };

export default async function TenantsPage() {
  const operator = await requireOperator();
  const tenants = await opsRepo.listTenantsForOps(
    asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId()),
  );
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Tenants"
        sub={`${tenants.length} ${tenants.length === 1 ? 'tenant' : 'tenants'} on this deployment.`}
      />
      <Card>
        <DataTable
          caption="Tenants"
          rows={tenants}
          rowKey={(t) => t.id}
          empty="No tenants yet. Run the seed to create the demo tenant."
          columns={[
            { key: 'name', header: 'Tenant', render: (t) => <a href={`/ops/tenants/${t.id}`}>{t.name}</a> },
            { key: 'slug', header: 'Slug', mono: true, render: (t) => t.slug },
            {
              key: 'package',
              header: 'Package',
              render: (t) => t.package.charAt(0).toUpperCase() + t.package.slice(1),
            },
            {
              key: 'demo',
              header: 'Kind',
              render: (t) => (t.isDemo ? <Chip tone="info">Demo</Chip> : <Chip tone="ok">Client</Chip>),
            },
            { key: 'users', header: 'Users', align: 'right', render: (t) => t.userCount },
          ]}
        />
      </Card>
    </>
  );
}
