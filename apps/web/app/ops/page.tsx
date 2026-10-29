import { paidTierRequired } from '@marsa/ai';
import { CREW } from '@marsa/core/crew';
import { DEFAULT_MONTHLY_AI_BUDGET_USD } from '@marsa/core/ops/alerts';
import { startOfLocalDay } from '@marsa/core/time';
import { demoAdminRepo, opsAlertsRepo, opsConsoleRepo, opsRepo, platformSettingsRepo } from '@marsa/db';
import { DEMO_SCENARIOS, DEMO_USERS } from '@marsa/fixtures';
import { Badge, Button, DataTable, Fact, FactsStrip, Notice, Panel, Section, StatusDot } from '@marsa/ui';
import { AlertTriangle } from 'lucide-react';
import type { Metadata } from 'next';
import { isOfflineDemo } from '@/lib/ai';
import { env } from '@/lib/server';
import { ForwardingCard } from './_components/forwarding-card';
import { GeminiTierCard } from './_components/gemini-tier-card';
import { OfflineBadge, OpsHead } from './_components/ops-head';
import { ViewAsButton } from './_components/view-as-button';
import { opsContext } from './_lib/context';
import { demoPresenter, pickDemoTenant } from './_lib/demo';
import { ms, opsAgo, opsShort, opsTime, OPS_TIME_ZONE, percent, shortTrace, usd } from './_lib/format';
import { healthWords } from './_lib/health-words';
import { LEVEL_TONE, tenantCards, thresholds } from './_lib/overview';
import {
  AdvanceTimeRow,
  AiModeRow,
  MakeItTodayRow,
  PackageRow,
  PauseCrewRow,
  ResetRow,
  SendBriefRow,
} from './demo/controls';
import { RunScenario } from './demo/scenario-forms';

export const metadata: Metadata = { title: 'Overview' };

// Overview (07 §4.1, design/screens/Ops): the day's figures, each tenant's health as a table row (the
// thresholds in core decide the dot, its words say why), the latest AI calls and error groups, the demo's
// controls and scenarios, the queues, and below them the alerts, recent problems and workers.

const PROBLEM_LABEL = {
  job: 'Job failed',
  ai: 'AI error',
  error: 'Error',
  execution: 'Execution failed',
} as const;

const PACKAGE_LABEL = { core: 'Core', growth: 'Growth', full: 'Full' } as const;

const QUEUE_ROWS = 6;

/** A trace code that opens the trace, above the row's own link (07 §4: every row links to its trace). */
function TraceLink({ id }: { id: string | null }) {
  return id ? (
    <a href={`/ops/traces/${id}`} className="lnk mono row-act">
      {shortTrace(id)}
    </a>
  ) : (
    '—'
  );
}

export default async function OpsOverview() {
  const { op, tenantId, tenants, now } = await opsContext();
  const t = thresholds();
  const e = env();
  const day = new Date(now.getTime() - 86_400_000);
  const [rows, problems, beats, alerts, paidTier, listed, aiCalls, errorGroups, queues, jobRuns] =
    await Promise.all([
      opsConsoleRepo.overview(op, now, startOfLocalDay(now, OPS_TIME_ZONE)),
      opsConsoleRepo.recentProblems(op, { tenantId, limit: 50 }),
      opsConsoleRepo.listHeartbeats(op),
      opsAlertsRepo.listAlerts(op, { tenantId, limit: 20 }),
      platformSettingsRepo.getSetting(op, 'gemini_paid_tier_confirmed'),
      opsRepo.listTenantsForOps(op),
      opsConsoleRepo.listAiCalls(op, { tenantId }, { limit: 5 }),
      opsConsoleRepo.listErrorGroups(op, { now, tenantId, status: 'open', limit: 5 }),
      opsConsoleRepo.queueByName(op, { now, tenantId }),
      opsConsoleRepo.jobEventsByName(op, day, tenantId),
    ]);
  const cards = tenantCards(tenantId ? rows.filter((r) => r.id === tenantId) : rows, now, t);
  const latestBeat = beats[0]?.lastBeatAt ?? null;
  const workerSilent = !latestBeat || now.getTime() - latestBeat.getTime() > t.workerSilentMinutes * 60_000;

  // The demo the side column drives: the picked tenant when it is a demo, else the seeded one.
  const demo = pickDemoTenant(listed, tenantId);
  const demoRow = demo ? rows.find((r) => r.id === demo.id) : undefined;
  const [canonical, demoUsers, demoControls] = demo
    ? await Promise.all([
        demoAdminRepo.canonicalDemoTenant(op),
        opsRepo.listTenantUsersForOps(op, demo.id),
        demoAdminRepo.demoControlState(op, demo.id),
      ])
    : [null, [], null];
  const presenter = demoPresenter(demoUsers);
  const owner = demoUsers.find((u) => u.role === 'owner' && u.isActive);
  const ownerName = owner
    ? (DEMO_USERS.find((d) => d.email === owner.email)?.salutation ?? owner.name)
    : null;
  const demoOffline = demoRow ? isOfflineDemo(demoRow) : false;

  const sum = (pick: (c: (typeof cards)[number]) => number) => cards.reduce((n, c) => n + pick(c), 0);
  const budget = sum((c) => c.budgetUsd ?? DEFAULT_MONTHLY_AI_BUDGET_USD);
  const failedByName = new Map(jobRuns.map((r) => [r.jobName, r.failed]));
  // Busy queues first (waiting, then running, then failing), then the rest by name.
  const queueRows = queues
    .map((q) => ({ ...q, failed: failedByName.get(q.name) ?? 0 }))
    .sort(
      (a, b) =>
        b.queued + b.retry - (a.queued + a.retry) ||
        b.active - a.active ||
        b.failed - a.failed ||
        a.name.localeCompare(b.name),
    );
  const scope = tenantId ? (tenants.find((x) => x.id === tenantId)?.name ?? 'One tenant') : 'All tenants';

  return (
    <>
      <OpsHead
        title="Overview"
        meta={`${scope} · last 24 h · ${OPS_TIME_ZONE}`}
        actions={
          <>
            {demoOffline ? <OfflineBadge /> : null}
            {demo ? (
              <Button href={`/ops/demo/whatsapp?tenant=${demo.id}`} variant="secondary">
                WhatsApp simulator
              </Button>
            ) : null}
            {presenter ? (
              <ViewAsButton userId={presenter.id} label="Impersonate" variant="secondary" size="md" />
            ) : null}
          </>
        }
      />
      {paidTierRequired(e, paidTier?.enabled ?? null) ? (
        <Notice
          icon={<AlertTriangle size={16} aria-hidden />}
          tone="crit"
          title="Gemini paid tier not confirmed"
        >
          AI calls for client tenants are refused; demo tenants still work. Confirm it under Gemini paid tier
          once billing is enabled.
        </Notice>
      ) : null}
      {workerSilent ? (
        <Notice icon={<AlertTriangle size={16} aria-hidden />} tone="crit" title="Jobs are not running">
          No worker heartbeat {latestBeat ? `since ${opsTime(latestBeat)}` : 'yet'}: start the worker (
          <span className="mono">pnpm dev</span> or the worker container).
        </Notice>
      ) : null}

      <FactsStrip>
        <Fact label="Tenants" value={cards.length} />
        <Fact label="Pending approvals" value={sum((c) => c.row.pendingApprovals)} />
        <Fact label="Jobs failed · 24 h" value={sum((c) => c.row.failedJobs24h)} />
        <Fact label="AI errors · 24 h" value={sum((c) => c.row.ai24h.errors)} />
        <Fact label="AI cost today" value={`USD ${sum((c) => c.row.spendTodayUsd).toFixed(2)}`} />
        <Fact
          label="AI cost month vs budget"
          value={
            budget > 0
              ? percent(
                  sum((c) => c.row.spendMonthUsd),
                  budget,
                )
              : '—'
          }
        />
      </FactsStrip>

      <div className="ops-cols">
        <div className="ops-col-main">
          <Section
            title="Tenants"
            action={
              <a href="/ops/tenants/new" className="lnk">
                Add tenant
              </a>
            }
          >
            <Panel>
              <DataTable
                caption="Tenants"
                rows={cards}
                rowKey={(c) => c.row.id}
                rowHref={(c) => `/ops/tenants/${c.row.id}`}
                empty="No tenants yet. Run the seed to create the demo tenant."
                columns={[
                  {
                    key: 'name',
                    header: 'Tenant',
                    strong: true,
                    render: (c) => (
                      <span className="ops-name">
                        {c.row.name}
                        {c.row.isDemo ? <Badge tone="info">Demo</Badge> : null}
                      </span>
                    ),
                  },
                  { key: 'package', header: 'Package', render: (c) => PACKAGE_LABEL[c.row.package] },
                  { key: 'crew', header: 'Crew', render: (c) => `${c.row.crewHired} hired` },
                  {
                    key: 'approvals',
                    header: 'Approvals',
                    align: 'right',
                    render: (c) => c.row.pendingApprovals,
                  },
                  { key: 'jobs', header: 'Jobs failed', align: 'right', render: (c) => c.row.failedJobs24h },
                  { key: 'ai', header: 'AI errors', align: 'right', render: (c) => c.row.ai24h.errors },
                  {
                    key: 'cost',
                    header: 'AI cost today / month',
                    align: 'right',
                    render: (c) => `${c.row.spendTodayUsd.toFixed(2)} / ${c.row.spendMonthUsd.toFixed(2)}`,
                  },
                  {
                    key: 'sync',
                    header: 'Last mail sync',
                    render: (c) =>
                      c.row.activeMailboxes === 0 && !c.row.lastMailSyncAt
                        ? 'No mailbox'
                        : opsShort(c.row.lastMailSyncAt, now),
                  },
                  {
                    key: 'health',
                    header: 'Health',
                    render: (c) => <StatusDot tone={LEVEL_TONE[c.level]}>{healthWords(c.metrics)}</StatusDot>,
                  },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Latest AI calls"
            action={
              <a href="/ops/ai-calls" className="lnk">
                All AI calls
              </a>
            }
          >
            <Panel>
              <DataTable
                caption="Latest AI calls"
                rows={aiCalls.rows}
                rowKey={(c) => c.id}
                rowHref={(c) => `/ops/ai-calls/${c.id}`}
                empty="No AI calls yet."
                columns={[
                  { key: 'time', header: 'Time', render: (c) => opsShort(c.createdAt, now) },
                  {
                    key: 'role',
                    header: 'Crew role',
                    render: (c) => (c.crewRoleKey ? CREW[c.crewRoleKey].title : 'System'),
                  },
                  { key: 'prompt', header: 'Prompt', mono: true, render: (c) => c.promptKey },
                  { key: 'tier', header: 'Tier', render: (c) => c.tier },
                  { key: 'latency', header: 'Latency', align: 'right', render: (c) => ms(c.latencyMs) },
                  {
                    key: 'tokens',
                    header: 'Tokens',
                    align: 'right',
                    render: (c) => ((c.tokensIn ?? 0) + (c.tokensOut ?? 0)).toLocaleString('en-US'),
                  },
                  { key: 'cost', header: 'Cost', align: 'right', render: (c) => usd(c.costUsd) },
                  {
                    key: 'schema',
                    header: 'Schema',
                    render: (c) =>
                      c.errorKind ? (
                        <StatusDot tone="crit">{c.errorKind.replaceAll('_', ' ')}</StatusDot>
                      ) : c.schemaValid ? (
                        <StatusDot tone="ok">Valid</StatusDot>
                      ) : (
                        <StatusDot tone="crit">Invalid</StatusDot>
                      ),
                  },
                  {
                    key: 'trace',
                    header: 'Trace',
                    mono: true,
                    render: (c) => <TraceLink id={c.traceId} />,
                  },
                ]}
              />
            </Panel>
            {demoOffline ? (
              <span className="meta">
                Offline mode replays recorded responses. An unrecorded call fails loudly here and in Errors.
              </span>
            ) : null}
          </Section>

          <Section
            title="Errors · grouped"
            action={
              <a href="/ops/errors" className="lnk">
                All errors
              </a>
            }
          >
            <Panel>
              <DataTable
                caption="Open error groups"
                rows={errorGroups}
                rowKey={(g) => g.fingerprint}
                rowHref={(g) => `/ops/errors/${encodeURIComponent(g.fingerprint)}`}
                empty="No open errors."
                columns={[
                  {
                    key: 'error',
                    header: 'Error',
                    strong: true,
                    wrap: true,
                    render: (g) => g.message.slice(0, 120),
                  },
                  {
                    key: 'where',
                    header: 'Where',
                    mono: true,
                    render: (g) => g.places[0] ?? g.services[0] ?? '—',
                  },
                  { key: 'count', header: 'Count', align: 'right', render: (g) => g.total },
                  { key: 'first', header: 'First seen', render: (g) => opsShort(g.firstSeen, now) },
                  { key: 'last', header: 'Last seen', render: (g) => opsShort(g.lastSeen, now) },
                  {
                    key: 'trace',
                    header: 'Trace',
                    mono: true,
                    render: (g) => <TraceLink id={g.latestTraceId} />,
                  },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Alerts"
            action={<span className="meta">Checked every 5 minutes; emailed to the operator</span>}
          >
            <Panel>
              <DataTable
                caption="Alerts"
                rows={alerts}
                rowKey={(a) => a.alert.key}
                empty="No alerts."
                columns={[
                  {
                    key: 'state',
                    header: 'State',
                    render: (a) =>
                      a.alert.active ? (
                        <StatusDot tone={a.alert.severity === 'critical' ? 'crit' : 'warn'}>
                          {a.alert.severity === 'critical' ? 'Alert' : 'Warning'}
                        </StatusDot>
                      ) : (
                        <StatusDot tone="muted">Resolved</StatusDot>
                      ),
                  },
                  {
                    key: 'message',
                    header: 'Alert',
                    strong: true,
                    wrap: true,
                    render: (a) =>
                      a.alert.link ? (
                        <a href={a.alert.link} className="lnk">
                          {a.alert.message}
                        </a>
                      ) : (
                        a.alert.message
                      ),
                  },
                  { key: 'value', header: 'Value', render: (a) => a.alert.value ?? '—' },
                  { key: 'threshold', header: 'Threshold', render: (a) => a.alert.threshold ?? '—' },
                  { key: 'since', header: 'Since', render: (a) => opsShort(a.alert.firstFiredAt, now) },
                  {
                    key: 'notified',
                    header: 'Last sent',
                    render: (a) =>
                      a.alert.lastNotifiedAt ? opsAgo(a.alert.lastNotifiedAt, now) : 'Not sent',
                  },
                ]}
              />
            </Panel>
          </Section>

          <Section
            title="Recent problems"
            action={
              <span className="meta">Failed jobs, AI errors, recorded errors and failed executions</span>
            }
          >
            <Panel>
              <DataTable
                caption="Recent problems"
                rows={problems}
                rowKey={(p) => `${p.kind}-${p.createdAt.toISOString()}-${p.traceId}-${p.title}`}
                rowHref={(p) => (p.traceId ? `/ops/traces/${p.traceId}` : null)}
                empty="Nothing has gone wrong recently."
                columns={[
                  { key: 'time', header: 'Time', render: (p) => opsShort(p.createdAt, now) },
                  {
                    key: 'kind',
                    header: 'Kind',
                    render: (p) => <StatusDot tone="crit">{PROBLEM_LABEL[p.kind]}</StatusDot>,
                  },
                  { key: 'tenant', header: 'Tenant', render: (p) => p.tenantName ?? 'System' },
                  { key: 'what', header: 'What', mono: true, render: (p) => p.title },
                  {
                    key: 'detail',
                    header: 'Detail',
                    wrap: true,
                    muted: true,
                    render: (p) => (p.detail ?? '').slice(0, 140),
                  },
                  {
                    key: 'trace',
                    header: 'Trace',
                    mono: true,
                    render: (p) => <TraceLink id={p.traceId} />,
                  },
                ]}
              />
            </Panel>
          </Section>

          <ForwardingCard op={op} now={now} />

          <Section title="Workers" action={<span className="meta">Heartbeats every 30 s</span>}>
            <Panel>
              <DataTable
                caption="Worker heartbeats"
                rows={beats}
                rowKey={(b) => b.instanceId}
                empty="No worker has started yet."
                columns={[
                  { key: 'id', header: 'Instance', mono: true, render: (b) => b.instanceId },
                  { key: 'version', header: 'Version', mono: true, render: (b) => b.version },
                  { key: 'started', header: 'Started', render: (b) => opsShort(b.startedAt, now) },
                  { key: 'beat', header: 'Last beat', render: (b) => opsAgo(b.lastBeatAt, now) },
                  { key: 'job', header: 'Last job', render: (b) => opsAgo(b.lastJobAt, now) },
                ]}
              />
            </Panel>
          </Section>
        </div>

        <div className="ops-col-side">
          {demo && demoRow && demoControls ? (
            <>
              <Section title="Demo controls" action={<span className="meta">{demo.name}</span>}>
                <Panel>
                  {canonical?.id === demo.id ? <ResetRow /> : null}
                  <MakeItTodayRow tenantId={demo.id} />
                  <AiModeRow tenantId={demo.id} offline={demoOffline} locked={e.AI_OFFLINE_MODE} />
                  <PackageRow tenantId={demo.id} full={demoRow.package === 'full'} />
                  <AdvanceTimeRow tenantId={demo.id} />
                  {ownerName ? <SendBriefRow tenantId={demo.id} to={ownerName} /> : null}
                  <PauseCrewRow tenantId={demo.id} paused={demoControls.paused} />
                </Panel>
              </Section>
              <Section
                title="Inject scenario"
                action={
                  <a href="/ops/demo/outbox" className="lnk">
                    Demo outbox
                  </a>
                }
              >
                <Panel>
                  <ol className="ops-scn-list" aria-label="Scenarios">
                    {DEMO_SCENARIOS.map((def) => {
                      const locked = def.full && demoRow.package !== 'full';
                      return (
                        <li key={def.key} className="ops-scn">
                          <span className="num c-muted">{def.number}</span>
                          <span>
                            {def.title.replace(/\s*\(Full\)$/, '')}
                            {def.full ? <span className="c-muted"> · Full</span> : null}
                          </span>
                          {def.open ? (
                            <Button
                              href={def.open}
                              size="sm"
                              variant="ghost"
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open
                            </Button>
                          ) : (
                            <RunScenario
                              tenantId={demo.id}
                              scenarioKey={def.key}
                              label="Run"
                              name={def.title}
                              variant="ghost"
                              disabled={locked}
                              disabledReason={locked ? 'Needs the Full package' : undefined}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </Panel>
              </Section>
            </>
          ) : null}

          <Section
            title="Job queues"
            action={
              <a href="/ops/jobs" className="lnk">
                Jobs
              </a>
            }
          >
            <Panel>
              <DataTable
                caption="Job queues"
                rows={queueRows.slice(0, QUEUE_ROWS)}
                rowKey={(q) => q.name}
                rowHref={(q) => `/ops/jobs?name=${encodeURIComponent(q.name)}`}
                empty="No queue yet: start the worker once."
                columns={[
                  { key: 'name', header: 'Job', mono: true, render: (q) => q.name },
                  { key: 'queued', header: 'Queued', align: 'right', render: (q) => q.queued + q.retry },
                  { key: 'active', header: 'Running', align: 'right', render: (q) => q.active },
                  { key: 'failed', header: 'Failed', align: 'right', render: (q) => q.failed },
                ]}
              />
            </Panel>
          </Section>

          <GeminiTierCard op={op} now={now} />
        </div>
      </div>
    </>
  );
}
