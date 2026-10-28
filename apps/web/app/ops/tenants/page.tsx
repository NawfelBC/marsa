import { asOperator, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Button, Card, Chip, DataTable, PageHead } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';

export const metadata: Metadata = { title: 'Tenants' };

// Every client of this deployment (02 §2.17), and the way to set up a new one.

export default async function TenantsPage() {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const tenants = await opsRepo.listTenantsForOps(op);
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Tenants"
        sub="Each client company, its package and its health. Set a new client up here."
        actions={
          <Button href="/ops/tenants/new" variant="primary">
            New tenant
          </Button>
        }
      />
      <Card>
        <DataTable
          caption="Tenants"
          rows={tenants}
          rowKey={(t) => t.id}
          columns={[
            { key: 'name', header: 'Company', render: (t) => <a href={`/ops/tenants/${t.id}`}>{t.name}</a> },
            { key: 'slug', header: 'Short name', mono: true, render: (t) => t.slug },
            { key: 'package', header: 'Package', render: (t) => t.package },
            {
              key: 'kind',
              header: '',
              render: (t) => (t.isDemo ? <Chip tone="info">Demo</Chip> : <Chip tone="muted">Client</Chip>),
            },
          ]}
        />
      </Card>
    </>
  );
}
