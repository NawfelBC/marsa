import { CREW } from '@marsa/core/crew';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { FULL_CREW } from '@marsa/crew';
import { demoAdminRepo, forTenant, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { Card, CardHeader, Chip, Cluster, EmptyState, PageHead, Stack } from '@marsa/ui/legacy';
import { localDateString, localParts } from '@marsa/core/time';
import type { Metadata } from 'next';
import { isOfflineDemo } from '@/lib/ai';
import { clock, db, env } from '@/lib/server';
import { opsContext, type SearchParams } from '../_lib/context';
import { pickDemoTenant } from '../_lib/demo';
import {
  AdvanceTime,
  AiModeSwitch,
  ClearOutbox,
  MakeItToday,
  PackageSwitch,
  PauseCrew,
  ResetDemo,
} from './forms';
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
  const [tenant, crew, canonical, anchor, controls] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.listCrew(scope),
    demoAdminRepo.canonicalDemoTenant(op),
    demoAdminRepo.lastAnchor(op, listed.id),
    demoAdminRepo.demoControlState(op, listed.id),
  ]);
  const isCanonical = canonical?.id === listed.id;
  const now = await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW);
  const offline = isOfflineDemo(tenant);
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
                ? // Dates read as everywhere else ("27 Oct 2026, 09:46"), not ISO.
                  `The demo's "now" is ${shortDate(new Date(`${anchor.anchor.date}T12:00:00Z`), 'UTC')} ${anchor.anchor.date.slice(0, 4)}, ${anchor.anchor.time} (${anchor.anchor.timeZone}), set ${shortDate(anchor.at, 'UTC')}, ${clockTime(anchor.at, 'UTC')} UTC.`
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
      <Card as="section" aria-label="AI mode">
        <Stack gap={12}>
          <CardHeader
            title="AI mode"
            titleAs="h2"
            subtitle={
              env().AI_OFFLINE_MODE
                ? 'Offline for every demo (AI_OFFLINE_MODE=true on this server).'
                : offline
                  ? 'Offline: recorded answers, paced like the real thing; no network needed.'
                  : 'Live: real AI calls with real latency.'
            }
          />
          <Cluster gap={10}>
            <Chip tone={offline ? 'info' : 'ok'} dot>
              {offline ? 'Offline demo mode' : 'Live'}
            </Chip>
          </Cluster>
          {env().AI_OFFLINE_MODE ? null : <AiModeSwitch tenantId={tenant.id} offline={offline} />}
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
      <Card as="section" aria-label="Crew and time">
        <Stack gap={12}>
          <CardHeader
            title="Crew and time"
            titleAs="h2"
            subtitle={`The demo's clock reads ${clockLabel(now, tenant.timezone)}.${
              controls.paused ? ' The crew is paused: new work waits.' : ''
            }`}
          />
          <Cluster gap={16}>
            <PauseCrew tenantId={tenant.id} paused={controls.paused} />
            <ClearOutbox tenantId={tenant.id} />
          </Cluster>
          <AdvanceTime tenantId={tenant.id} />
        </Stack>
      </Card>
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

/** "2026-10-27 09:46" in the tenant's time zone. */
function clockLabel(at: Date, timeZone: string): string {
  const p = localParts(at, timeZone);
  return `${localDateString(at, timeZone)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}
