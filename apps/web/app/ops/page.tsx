import { paidTierRequired } from '@marsa/ai';
import { opsAlertsRepo, opsConsoleRepo, platformSettingsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, DataTable, Dot, EmptyState, Grid, PageHead, Progress } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { env } from '@/lib/server';
import { ForwardingCard } from './_components/forwarding-card';
import { GeminiTierCard } from './_components/gemini-tier-card';
import { opsContext } from './_lib/context';
import { opsAgo, opsTime, percent, shortTrace, usd } from './_lib/format';
import { LEVEL_LABEL, LEVEL_TONE, tenantCards, thresholds, type TenantCard } from './_lib/overview';

export const metadata: Metadata = { title: 'Overview' };

// Overview (07 §4.1): one card per tenant with a status dot from the thresholds, the worker heartbeat,
// and the recent problems across tenants, each linking to its trace.

const PROBLEM_LABEL = {
  job: 'Job failed',
  ai: 'AI error',
  error: 'Error',
  execution: 'Execution failed',
} as const;

function MetricRow({ label, value, level }: { label: string; value: string; level: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className="m-ops-metric">
      <span className="m-ops-metric-label">{label}</span>
      <span className="m-ops-metric-value">
        <span className="m-num">{value}</span>
        <Dot tone={LEVEL_TONE[level]} label={LEVEL_LABEL[level]} />
      </span>
    </div>
  );
}

function TenantHealthCard({ card, now }: { card: TenantCard; now: Date }) {
  const { row, metrics } = card;
  const share = card.budgetUsd ? row.spendMonthUsd / card.budgetUsd : null;
  const errors = row.connections.filter((c) => c.status === 'error');
  return (
    <Card as="section" aria-label={row.name}>
      <CardHeader
        title={
          <span className="m-cluster" style={{ gap: 8 }}>
            <Dot tone={LEVEL_TONE[card.level]} label={LEVEL_LABEL[card.level]} />
            <a href={`/ops/tenants/${row.id}`}>{row.name}</a>
          </span>
        }
        action={row.isDemo ? <Chip tone="info">Demo</Chip> : <Chip tone="ok">Client</Chip>}
      />
      <MetricRow
        label="Last mail sync"
        value={row.activeMailboxes === 0 ? 'No mailbox' : opsAgo(row.lastMailSyncAt, now)}
        level={metrics.mailSync}
      />
      <MetricRow
        label="Queue"
        value={
          row.queue.depth === 0 ? 'Empty' : `${row.queue.depth} · oldest ${opsAgo(row.queue.oldestAt, now)}`
        }
        level={metrics.queue}
      />
      <MetricRow
        label="Failed jobs, 24 h"
        value={row.failedJobs24h === 0 ? '0' : `${row.failedJobs24h} · ${row.topFailedJob ?? ''}`}
        level={metrics.failedJobs}
      />
      <MetricRow
        label="AI errors, 15 min / 24 h"
        value={`${percent(row.ai15m.errors, row.ai15m.calls)} / ${percent(row.ai24h.errors, row.ai24h.calls)}`}
        level={metrics.aiErrors}
      />
      <MetricRow
        label="AI spend this month"
        value={
          card.budgetUsd ? `${usd(row.spendMonthUsd)} of ${usd(card.budgetUsd)}` : usd(row.spendMonthUsd)
        }
        level={metrics.aiBudget}
      />
      {share !== null ? (
        <Progress value={Math.min(100, Math.round(share * 100))} thin label="AI budget used" />
      ) : null}
      <MetricRow
        label="Approvals pending"
        value={
          row.pendingApprovals === 0
            ? '0'
            : `${row.pendingApprovals} · oldest ${opsAgo(row.oldestPendingAt, now)}`
        }
        level={metrics.approvals}
      />
      <MetricRow
        label="Needs review"
        value={`${row.needsReview.messages} messages · ${row.needsReview.documents} documents`}
        level={metrics.needsReview}
      />
      <MetricRow
        label="Brief"
        value={
          row.briefSchedule
            ? card.briefMissed
              ? `Missed today · last ${opsAgo(row.lastBriefSentAt, now)}`
              : `Last ${opsAgo(row.lastBriefSentAt, now)}`
            : 'Not scheduled'
        }
        level={metrics.brief}
      />
      <MetricRow
        label="Connections"
        value={
          row.connections.length === 0
            ? 'None'
            : errors.length > 0
              ? `${errors.map((c) => c.displayName).join(', ')} in error`
              : `${row.connections.length} connected`
        }
        level={metrics.connections}
      />
    </Card>
  );
}

export default async function OpsOverview() {
  const { op, tenantId, now } = await opsContext();
  const t = thresholds();
  const [rows, problems, beats, alerts, paidTier] = await Promise.all([
    opsConsoleRepo.overview(op, now),
    opsConsoleRepo.recentProblems(op, { tenantId, limit: 50 }),
    opsConsoleRepo.listHeartbeats(op),
    opsAlertsRepo.listAlerts(op, { tenantId, limit: 20 }),
    platformSettingsRepo.getSetting(op, 'gemini_paid_tier_confirmed'),
  ]);
  const cards = tenantCards(tenantId ? rows.filter((r) => r.id === tenantId) : rows, now, t);
  const latestBeat = beats[0]?.lastBeatAt ?? null;
  const workerSilent = !latestBeat || now.getTime() - latestBeat.getTime() > t.workerSilentMinutes * 60_000;
  const counts = { bad: 0, warn: 0, ok: 0 };
  for (const c of cards) counts[c.level]++;
  return (
    <>
      <PageHead
        eyebrow="Marsa operator"
        title="Overview"
        sub={`${cards.length} ${cards.length === 1 ? 'tenant' : 'tenants'} · ${counts.bad} with problems · ${counts.warn} to look at`}
      />
      {paidTierRequired(env(), paidTier?.enabled ?? null) ? (
        <div className="m-ops-banner" role="alert" style={{ marginBottom: 16 }}>
          The Gemini paid tier is not confirmed. AI calls for client tenants are refused; demo tenants still
          work. Confirm it under Gemini paid tier below once billing is enabled.
        </div>
      ) : null}
      {workerSilent ? (
        <div className="m-ops-banner" role="alert" style={{ marginBottom: 16 }}>
          No worker heartbeat {latestBeat ? `since ${opsTime(latestBeat)}` : 'yet'}. Jobs are not running:
          start the worker (<span className="m-mono">pnpm dev</span> or the worker container).
        </div>
      ) : null}
      {cards.length === 0 ? (
        <Card>
          <EmptyState title="No tenants yet">Run the seed to create the demo tenant.</EmptyState>
        </Card>
      ) : (
        <Grid min={320}>
          {cards.map((card) => (
            <TenantHealthCard key={card.row.id} card={card} now={now} />
          ))}
        </Grid>
      )}
      <Card as="section" aria-label="Alerts" style={{ marginTop: 16 }}>
        <CardHeader
          title="Alerts"
          subtitle="Checked every 5 minutes; emailed to the operator alert address"
        />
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
                  <Chip tone={a.alert.severity === 'critical' ? 'crit' : 'warn'}>
                    {a.alert.severity === 'critical' ? 'Alert' : 'Warning'}
                  </Chip>
                ) : (
                  <Chip tone="muted">Resolved</Chip>
                ),
            },
            {
              key: 'message',
              header: 'Alert',
              render: (a) => (a.alert.link ? <a href={a.alert.link}>{a.alert.message}</a> : a.alert.message),
            },
            { key: 'value', header: 'Value', render: (a) => a.alert.value ?? '—' },
            { key: 'threshold', header: 'Threshold', render: (a) => a.alert.threshold ?? '—' },
            { key: 'since', header: 'Since', mono: true, render: (a) => opsTime(a.alert.firstFiredAt) },
            {
              key: 'notified',
              header: 'Last sent',
              render: (a) => (a.alert.lastNotifiedAt ? opsAgo(a.alert.lastNotifiedAt, now) : 'Not sent'),
            },
          ]}
        />
      </Card>
      <Card as="section" aria-label="Recent problems" style={{ marginTop: 16 }}>
        <CardHeader
          title="Recent problems"
          subtitle="Failed jobs, AI errors, recorded errors and failed executions"
        />
        <DataTable
          caption="Recent problems"
          rows={problems}
          rowKey={(p) => `${p.kind}-${p.createdAt.toISOString()}-${p.traceId}-${p.title}`}
          empty="Nothing has gone wrong recently."
          columns={[
            { key: 'time', header: 'Time', mono: true, render: (p) => opsTime(p.createdAt) },
            { key: 'kind', header: 'Kind', render: (p) => <Chip tone="crit">{PROBLEM_LABEL[p.kind]}</Chip> },
            { key: 'tenant', header: 'Tenant', render: (p) => p.tenantName ?? 'System' },
            { key: 'what', header: 'What', mono: true, render: (p) => p.title },
            {
              key: 'detail',
              header: 'Detail',
              render: (p) => <span className="m-sub">{(p.detail ?? '').slice(0, 140)}</span>,
            },
            {
              key: 'trace',
              header: 'Trace',
              mono: true,
              render: (p) =>
                p.traceId ? <a href={`/ops/traces/${p.traceId}`}>{shortTrace(p.traceId)}</a> : '—',
            },
          ]}
        />
      </Card>
      <GeminiTierCard op={op} now={now} />
      <ForwardingCard op={op} now={now} />
      <Card as="section" aria-label="Workers" style={{ marginTop: 16 }}>
        <CardHeader title="Workers" subtitle="Heartbeats every 30 s" />
        <DataTable
          caption="Worker heartbeats"
          rows={beats}
          rowKey={(b) => b.instanceId}
          empty="No worker has started yet."
          columns={[
            { key: 'id', header: 'Instance', mono: true, render: (b) => b.instanceId },
            { key: 'version', header: 'Version', mono: true, render: (b) => b.version },
            { key: 'started', header: 'Started', mono: true, render: (b) => opsTime(b.startedAt) },
            { key: 'beat', header: 'Last beat', render: (b) => opsAgo(b.lastBeatAt, now) },
            { key: 'job', header: 'Last job', render: (b) => opsAgo(b.lastJobAt, now) },
          ]}
        />
      </Card>
    </>
  );
}
