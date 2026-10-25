import { ROLE_LABELS } from '@marsa/core/roles';
import { asOperator, opsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Breadcrumbs, Button, Card, CardHeader, Chip, DataTable, PageHead } from '@marsa/ui';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { startImpersonationAction } from '../../actions';

export default async function TenantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const tenant = await opsRepo.getTenantForOps(op, id.data);
  if (!tenant) notFound();
  const users = await opsRepo.listTenantUsersForOps(op, tenant.id);
  return (
    <>
      <Breadcrumbs items={[{ label: 'Tenants', href: '/ops/tenants' }, { label: tenant.name }]} />
      <PageHead
        eyebrow="Marsa operator"
        title={tenant.name}
        sub={`${tenant.slug} · ${tenant.package} package${tenant.isDemo ? ' · demo' : ''}`}
      />
      <Card>
        <CardHeader
          title="Users"
          subtitle="View as a user to see the app exactly as they do. Every view is logged."
        />
        <DataTable
          caption={`Users of ${tenant.name}`}
          rows={users}
          rowKey={(u) => u.id}
          columns={[
            { key: 'name', header: 'Name', render: (u) => u.name },
            { key: 'email', header: 'Email', mono: true, render: (u) => u.email },
            { key: 'role', header: 'Role', render: (u) => ROLE_LABELS[u.role] },
            {
              key: 'status',
              header: 'Status',
              render: (u) =>
                u.isActive ? (
                  <Chip tone="ok" dot>
                    Active
                  </Chip>
                ) : (
                  <Chip tone="muted">Deactivated</Chip>
                ),
            },
            {
              key: 'view',
              header: '',
              align: 'right',
              render: (u) =>
                u.isActive ? (
                  <form action={startImpersonationAction}>
                    <input type="hidden" name="userId" value={u.id} />
                    <Button type="submit" size="sm">
                      View as {u.name.split(' ')[0]}
                    </Button>
                  </form>
                ) : null,
            },
          ]}
        />
      </Card>
    </>
  );
}
