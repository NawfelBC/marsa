import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString, localParts } from '@marsa/core/time';
import {
  demoAdminRepo,
  forTenant,
  messagesRepo,
  opsConsoleRepo,
  opsRepo,
  systemContext,
  tenantsRepo,
} from '@marsa/db';
import { DEMO_USERS } from '@marsa/fixtures';
import { currentTraceId } from '@marsa/observability';
import { Button, EmptyState, Panel, Section, StatusDot } from '@marsa/ui';
import { Mail, MessageCircle } from 'lucide-react';
import type { Metadata } from 'next';
import { isOfflineDemo } from '@/lib/ai';
import { clock, db, env } from '@/lib/server';
import { OfflineBadge, OpsHead } from '../_components/ops-head';
import { ViewAsButton } from '../_components/view-as-button';
import { opsContext, type SearchParams } from '../_lib/context';
import { demoPresenter, pickDemoTenant } from '../_lib/demo';
import { opsShort } from '../_lib/format';
import {
  AdvanceTimeRow,
  AiModeRow,
  MakeItTodayRow,
  PackageRow,
  PauseCrewRow,
  SendBriefRow,
} from './controls';
import { ClearOutbox, ResetDemo } from './forms';
import { ScenariosSection } from './scenarios-section';

export const metadata: Metadata = { title: 'Demo' };

// The demo controls (09 §3, design/screens/OpsDemo): the reset around an anchor (§3.1), the scenarios
// (§3.3), what was "sent" (§3.7); beside them the controls (§3.2, §3.4–3.6), readiness and the meeting set-up.

const OUTBOX_SHOWN = 4;

export default async function DemoControlsPage({ searchParams }: { searchParams: SearchParams }) {
  const { op, tenantId } = await opsContext(await searchParams);
  const listed = pickDemoTenant(await opsRepo.listTenantsForOps(op), tenantId);
  if (!listed)
    return (
      <>
        <OpsHead title="Demo" />
        <Panel padded>
          <EmptyState title="No demo tenant">Run the seed to create the demo tenant.</EmptyState>
        </Panel>
      </>
    );
  const scope = forTenant(db(), systemContext(listed.id, currentTraceId()));
  const realNow = clock.now();
  const [tenant, canonical, anchor, controls, users, overview] = await Promise.all([
    tenantsRepo.getTenant(scope),
    demoAdminRepo.canonicalDemoTenant(op),
    demoAdminRepo.lastAnchor(op, listed.id),
    demoAdminRepo.demoControlState(op, listed.id),
    opsRepo.listTenantUsersForOps(op, listed.id),
    opsConsoleRepo.overview(op, realNow),
  ]);
  const outbox = await messagesRepo.outbox(scope, OUTBOX_SHOWN, controls.outboxClearedAt);
  const isCanonical = canonical?.id === listed.id;
  const now = await tenantsRepo.businessNow(scope, realNow, env().APP_NOW);
  const offline = isOfflineDemo(tenant);
  const presenter = demoPresenter(users);
  const owner = users.find((u) => u.role === 'owner' && u.isActive);
  const ownerName = owner
    ? (DEMO_USERS.find((d) => d.email === owner.email)?.salutation ?? owner.name)
    : null;
  const row = overview.find((r) => r.id === tenant.id);
  const briefToday =
    row?.lastBriefSentAt &&
    localDateString(row.lastBriefSentAt, tenant.timezone) === localDateString(now, tenant.timezone);
  const anchorText = anchor
    ? // Dates read as everywhere else ("27 Oct 2026, 09:46"), not ISO.
      `The demo's "now" is ${shortDate(new Date(`${anchor.anchor.date}T12:00:00Z`), 'UTC')} ${anchor.anchor.date.slice(0, 4)}, ${anchor.anchor.time} · set ${shortDate(anchor.at, 'UTC')}, ${clockTime(anchor.at, 'UTC')} UTC`
    : 'Not seeded yet.';

  return (
    <>
      <OpsHead
        title="Demo"
        meta={`${tenant.name} · demo tenant · every control is logged in Audit`}
        actions={
          <>
            {offline ? <OfflineBadge /> : null}
            <Button href={`/ops/demo/whatsapp?tenant=${tenant.id}`} variant="secondary">
              WhatsApp simulator
            </Button>
            {presenter ? (
              <ViewAsButton
                userId={presenter.id}
                label={`Open app as ${presenter.name.split(' ')[0]}`}
                variant="secondary"
                size="md"
              />
            ) : null}
          </>
        }
      />

      <div className="ops-cols">
        <div className="ops-col-main">
          <section className="panel ops-reset-panel" aria-label="Reset">
            {isCanonical ? (
              <ResetDemo last={anchorText} />
            ) : (
              <div className="ops-two-line">
                <h2 className="h2">Reset to canonical state</h2>
                <span className="meta">
                  {anchorText}. Reset rebuilds the canonical demo company only; this one is a copy.
                </span>
              </div>
            )}
          </section>

          <ScenariosSection
            op={op}
            scope={scope}
            tenantId={tenant.id}
            full={tenant.package === 'full'}
            now={now}
            realNow={realNow}
          />

          <Section
            title="Demo outbox"
            action={
              <div className="ops-btns">
                <ClearOutbox tenantId={tenant.id} />
                <a href={`/ops/demo/outbox?tenant=${tenant.id}`} className="lnk">
                  Full outbox
                </a>
              </div>
            }
          >
            <Panel>
              {outbox.length === 0 ? (
                <div className="ops-ob">
                  <span className="meta">
                    Nothing sent yet. Approve a draft in the demo tenant to see it here.
                  </span>
                </div>
              ) : (
                outbox.map((m) => (
                  <a key={m.id} href={`/ops/demo/outbox?tenant=${tenant.id}&m=${m.id}`} className="ops-ob">
                    <span className="ops-ob-ch" aria-label={m.channel === 'email' ? 'Email' : 'WhatsApp'}>
                      {m.channel === 'email' ? (
                        <Mail size={14} aria-hidden />
                      ) : (
                        <MessageCircle size={14} aria-hidden />
                      )}
                    </span>
                    <span className="ops-two-line">
                      <span dir="auto">{m.subject ?? m.bodyText?.slice(0, 80) ?? 'Message'}</span>
                      <span className="meta">
                        To {m.to.join(', ')}
                        {m.fromAddress ? ` · from ${m.fromAddress}` : ''}
                        {m.approvalTitle ? ` · ${m.approvalTitle}` : ''}
                      </span>
                    </span>
                    <span className="meta num">{opsShort(m.sentAt, realNow)}</span>
                  </a>
                ))
              )}
            </Panel>
          </Section>
        </div>

        <div className="ops-col-side">
          <Section title="Controls">
            <Panel>
              <AiModeRow tenantId={tenant.id} offline={offline} locked={env().AI_OFFLINE_MODE} />
              <PackageRow tenantId={tenant.id} full={tenant.package === 'full'} />
              <MakeItTodayRow tenantId={tenant.id} />
              <AdvanceTimeRow tenantId={tenant.id} clock={clockLabel(now, tenant.timezone)} />
              {ownerName ? <SendBriefRow tenantId={tenant.id} to={ownerName} /> : null}
              <PauseCrewRow tenantId={tenant.id} paused={controls.paused} />
            </Panel>
          </Section>

          <Section title="Readiness" action={<span className="mono c-muted">pnpm demo:check</span>}>
            <Panel>
              <div className="ops-chk">
                <span>Seeded around an anchor</span>
                {anchor ? (
                  <StatusDot tone="ok">{anchor.anchor.time}</StatusDot>
                ) : (
                  <StatusDot tone="warn">Not seeded</StatusDot>
                )}
              </div>
              <div className="ops-chk">
                <span>AI answers</span>
                <StatusDot tone={offline ? 'ok' : 'info'}>{offline ? 'Offline, recorded' : 'Live'}</StatusDot>
              </div>
              <div className="ops-chk">
                <span>Crew</span>
                <StatusDot tone={controls.paused ? 'warn' : 'ok'}>
                  {controls.paused ? 'Paused' : 'Working'}
                </StatusDot>
              </div>
              <div className="ops-chk">
                <span>Brief sent today</span>
                {briefToday && row?.lastBriefSentAt ? (
                  <StatusDot tone="ok">{clockTime(row.lastBriefSentAt, tenant.timezone)}</StatusDot>
                ) : (
                  <StatusDot tone="muted">Not yet</StatusDot>
                )}
              </div>
            </Panel>
            <span className="meta">
              Run <span className="mono">pnpm demo:check</span> before a meeting: every scenario offline and
              the key screens at both widths.
            </span>
          </Section>

          <Section title="During the meeting">
            <Panel padded className="ops-two-line ops-meeting">
              <span>
                Laptop on Home as {presenter?.name.split(' ')[0] ?? 'the presenter'}, phone on the WhatsApp
                simulator, this page in a second window that is not shared.
              </span>
              <a href={`/ops/demo/whatsapp?tenant=${tenant.id}`} className="lnk">
                Open the simulator and its kiosk link
              </a>
            </Panel>
          </Section>
        </div>
      </div>
    </>
  );
}

/** "2026-10-27 09:46" in the tenant's time zone. */
function clockLabel(at: Date, timeZone: string): string {
  const p = localParts(at, timeZone);
  return `${localDateString(at, timeZone)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}
