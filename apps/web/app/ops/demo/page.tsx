import {
  DEMO_INBOX_OPEN_HOURS,
  DEMO_INBOX_POLL_SECONDS,
  guestsLastHour,
  isDemoInboxOpen,
} from '@marsa/core/demo-inbox';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString, localParts } from '@marsa/core/time';
import {
  demoAdminRepo,
  forTenant,
  forwardingRepo,
  messagesRepo,
  opsConsoleRepo,
  opsRepo,
  organizationsRepo,
  systemContext,
  tenantsRepo,
} from '@marsa/db';
import { ALL_DEMO_ORGANIZATIONS, DEMO_USERS, renderDemoText, SUPPLIER_REPLY_SCRIPTS } from '@marsa/fixtures';
import { currentTraceId } from '@marsa/observability';
import { Button, EmptyState, Panel, Section, StatusDot } from '@marsa/ui';
import { Mail, MessageCircle } from 'lucide-react';
import type { Metadata } from 'next';
import { isOfflineDemo } from '@/lib/ai';
import { clock, db, env } from '@/lib/server';
import { REASONS } from '../_components/forwarding-card';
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
  ReplyPaceRow,
  SendBriefRow,
} from './controls';
import { TryOwnRfq, WhatsAppToPaste } from './procurement-demo';
import { ClearOutbox, ResetDemo } from './forms';
import { DemoInboxControls, ExtraSendersForm } from './inbox-card';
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
  const forwarding = await forwardingRepo.settingsView(scope);
  const [inbox, refused] = forwarding
    ? await Promise.all([
        forwardingRepo.demoInbox(op, forwarding.address),
        forwardingRepo.recentRejectionsFor(op, forwarding.address, 5),
      ])
    : [null, []];
  const isCanonical = canonical?.id === listed.id;
  const now = await tenantsRepo.businessNow(scope, realNow, env().APP_NOW);
  const offline = isOfflineDemo(tenant);
  const replyPace = demoReplyPaceOf(tenant.aiConfig as Record<string, unknown>);
  const customers = (await organizationsRepo.listOrganizations(scope, { kind: 'customer' }))
    .filter((c) => c.kind === 'customer' && c.emails.length > 0)
    .map((c) => ({ id: c.id, name: c.name }));
  const maas = SUPPLIER_REPLY_SCRIPTS.find((r) => r.channel === 'whatsapp' && r.scenario === 'dg_sea_export');
  const whatsappScript = maas
    ? {
        supplier: ALL_DEMO_ORGANIZATIONS.find((o) => o.key === maas.supplier)?.name ?? 'The agent',
        body: maas.body,
      }
    : null;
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

          {forwarding ? (
            <Section
              title="Live demo inbox"
              action={
                isDemoInboxOpen(inbox, realNow) && inbox?.openUntil ? (
                  <StatusDot tone="ok">Open until {clockTime(inbox.openUntil, tenant.timezone)}</StatusDot>
                ) : (
                  <StatusDot tone="muted">Allowed senders only</StatusDot>
                )
              }
            >
              <Panel>
                <DemoInboxControls
                  tenantId={tenant.id}
                  alias={forwarding.address}
                  open={isDemoInboxOpen(inbox, realNow)}
                  description={
                    isDemoInboxOpen(inbox, realNow)
                      ? `Guests this hour: ${guestsLastHour(inbox?.guestArrivals ?? [], realNow).length} of ${inbox?.hourlyCap ?? 0}. Read every ${DEMO_INBOX_POLL_SECONDS} seconds; closes by itself.`
                      : `Anyone whose email passes the authentication check can write to ${forwarding.address} for ${DEMO_INBOX_OPEN_HOURS} hours, up to ${inbox?.hourlyCap ?? 30} an hour. It then closes by itself.`
                  }
                />
                <div className="ctl">
                  <div>
                    <b>Last email in</b>
                    <span className="d">
                      {forwarding.lastMessage
                        ? `${forwarding.lastMessage.fromName ?? forwarding.lastMessage.fromAddress ?? 'Unknown'} · ${forwarding.lastMessage.subject ?? '(no subject)'} · ${opsShort(forwarding.lastMessage.createdAt, realNow)}`
                        : 'Nothing received yet.'}
                    </span>
                    <span className="d">
                      Always allowed by the client’s settings:{' '}
                      {[...forwarding.allowedSenderAddresses, ...forwarding.allowedSenderDomains].join(
                        ', ',
                      ) || 'nobody'}
                      .
                    </span>
                  </div>
                </div>
                <div className="ctl">
                  <div>
                    <b>Refused recently</b>
                    {refused.length === 0 ? (
                      <span className="d">Nobody was refused.</span>
                    ) : (
                      refused.map((r) => (
                        <span key={`${r.createdAt.toISOString()}-${r.fromAddress ?? ''}`} className="d">
                          {r.fromAddress ?? 'Unknown sender'} · {REASONS[r.reason] ?? r.reason}
                          {r.subject ? ` · ${r.subject}` : ''} · {opsShort(r.createdAt, realNow)}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                <div className="ctl">
                  <ExtraSendersForm
                    tenantId={tenant.id}
                    value={[
                      ...(inbox?.extraAddresses ?? []),
                      ...(inbox?.extraDomains ?? []).map((d) => `@${d}`),
                    ].join('\n')}
                  />
                </div>
              </Panel>
            </Section>
          ) : null}

          <ScenariosSection
            op={op}
            scope={scope}
            tenantId={tenant.id}
            full={tenant.package === 'full'}
            now={now}
            realNow={realNow}
          />

          <Section
            title="Rate procurement"
            action={<span className="meta">Scenarios 11 and 12, and a prospect’s own request</span>}
          >
            <Panel padded className="stack" style={{ gap: 16 }}>
              {whatsappScript ? (
                <WhatsAppToPaste
                  supplier={whatsappScript.supplier}
                  text={renderDemoText(whatsappScript.body, localDateString(now, tenant.timezone))}
                />
              ) : null}
              <div className="stack" style={{ gap: 6 }}>
                <strong>Try your own RFQ</strong>
                <span className="meta">
                  Paste the prospect’s request. It needs live AI; supplier replies are simulated and badged.
                </span>
                <TryOwnRfq tenantId={tenant.id} customers={customers} />
              </div>
            </Panel>
          </Section>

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
              <ReplyPaceRow tenantId={tenant.id} pace={replyPace} />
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

/** The demo's supplier reply pace (`tenants.ai_config.demoReplies`), normal unless set. */
function demoReplyPaceOf(aiConfig: Record<string, unknown>): 'normal' | 'fast' | 'off' {
  const v = aiConfig.demoReplies;
  return v === 'fast' || v === 'off' ? v : 'normal';
}
