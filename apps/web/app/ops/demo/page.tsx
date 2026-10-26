import { CREW } from '@marsa/core/crew';
import { FULL_CREW } from '@marsa/crew';
import { forTenant, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Card, CardHeader, Chip, EmptyState, PageHead, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { db } from '@/lib/server';
import { opsContext, type SearchParams } from '../_lib/context';
import { pickDemoTenant } from '../_lib/demo';
import { PackageSwitch } from './forms';

export const metadata: Metadata = { title: 'Demo controls' };

// The demo controls (09 §3.6), for the operator: the package the demo shows. Resetting the demo and
// advancing time join it with the demo console (M12).

export default async function DemoControlsPage({ searchParams }: { searchParams: SearchParams }) {
  const { op, tenantId } = await opsContext(await searchParams);
  const listed = pickDemoTenant(await opsRepo.listTenantsForOps(op), tenantId);
  if (!listed)
    return (
      <>
        <PageHead eyebrow="Demo" title="Demo controls" />
        <Card>
          <EmptyState title="No demo tenant">Run the seed to create the demo tenant.</EmptyState>
        </Card>
      </>
    );
  const scope = forTenant(db(), systemContext(listed.id, currentTraceId()));
  const [tenant, crew] = await Promise.all([tenantsRepo.getTenant(scope), tenantsRepo.listCrew(scope)]);
  const full = tenant.package === 'full';
  return (
    <>
      <PageHead
        eyebrow="Demo"
        title="Demo controls"
        sub={`${tenant.name} · ${full ? 'Full' : 'Growth'} package`}
      />
      <Card as="section" aria-label="Package">
        <Stack gap={12}>
          <CardHeader
            title="Package"
            titleAs="h2"
            subtitle="Open with the Growth story (as in the mockups), then show what the Full package adds."
          />
          <ul className="m-stack" style={{ gap: 6, margin: 0, paddingLeft: 0, listStyle: 'none' }}>
            {FULL_CREW.map((role) => {
              const row = crew.find((c) => c.roleKey === role);
              const hired = row?.enabled === true;
              return (
                <li key={role} className="m-cluster" style={{ gap: 8 }}>
                  <Chip tone={hired ? 'ok' : 'muted'}>{hired ? 'Hired' : 'Not hired'}</Chip>
                  <span>{CREW[role].title}</span>
                </li>
              );
            })}
          </ul>
          <PackageSwitch tenantId={tenant.id} full={full} />
        </Stack>
      </Card>
    </>
  );
}
