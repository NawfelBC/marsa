import { CREW } from '@marsa/core/crew';
import { FULL_CREW } from '@marsa/crew';
import { demoAdminRepo, forTenant, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Card, CardHeader, Chip, EmptyState, PageHead, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { clock, db, env } from '@/lib/server';
import { opsContext, type SearchParams } from '../_lib/context';
import { pickDemoTenant } from '../_lib/demo';
import { MakeItToday, PackageSwitch, ResetDemo } from './forms';
import { ScenariosSection } from './scenarios-section';

export const metadata: Metadata = { title: 'Demo controls' };

// The demo controls (09 §3), for the operator: reset and dates (§3.1–3.2), scenarios (§3.3), the
// package (§3.6).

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
  const [tenant, crew, canonical, anchor] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.listCrew(scope),
    demoAdminRepo.canonicalDemoTenant(op),
    demoAdminRepo.lastAnchor(op, listed.id),
  ]);
  const isCanonical = canonical?.id === listed.id;
  const now = await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW);
  const full = tenant.package === 'full';
  return (
    <>
      <PageHead
        eyebrow="Demo"
        title="Demo controls"
        sub={`${tenant.name} · ${full ? 'Full' : 'Growth'} package`}
      />
      <Card as="section" aria-label="Reset and dates">
        <Stack gap={12}>
          <CardHeader
            title="Reset and dates"
            titleAs="h2"
            subtitle={
              anchor
                ? `The demo's "now" is ${anchor.anchor.date} ${anchor.anchor.time} (${anchor.anchor.timeZone}), set ${anchor.at.toISOString().slice(0, 16).replace('T', ' ')} UTC.`
                : 'Not seeded yet.'
            }
          />
          {isCanonical ? (
            <ResetDemo />
          ) : (
            <p className="m-desc">Reset rebuilds the canonical demo company only; this one is a copy.</p>
          )}
          <MakeItToday tenantId={tenant.id} />
        </Stack>
      </Card>
      <ScenariosSection
        op={op}
        scope={scope}
        tenantId={tenant.id}
        full={tenant.package === 'full'}
        now={now}
        realNow={clock.now()}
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
