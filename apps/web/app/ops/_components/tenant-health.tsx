import { Panel, Progress, Section, StatusDot } from '@marsa/ui';
import { opsAgo, percent, usd } from '../_lib/format';
import { LEVEL_LABEL, LEVEL_TONE, type TenantCard } from '../_lib/overview';

// A tenant's health with its figures (07 §4.1): each metric's value and its dot from the thresholds. The
// Overview's table says what is wrong in words; this says by how much.

function Metric({ label, value, level }: { label: string; value: string; level: TenantCard['level'] }) {
  return (
    <div className="ctl">
      <b>{label}</b>
      <span className="ops-metric">
        <span className="num">{value}</span>
        <StatusDot tone={LEVEL_TONE[level]}>
          <span className="sr-only">{LEVEL_LABEL[level]}</span>
        </StatusDot>
      </span>
    </div>
  );
}

export function TenantHealth({ card, now }: { card: TenantCard; now: Date }) {
  const { row, metrics } = card;
  const errors = row.connections.filter((c) => c.status === 'error');
  const share = card.budgetUsd ? row.spendMonthUsd / card.budgetUsd : null;
  return (
    <Section
      title="Health"
      action={<StatusDot tone={LEVEL_TONE[card.level]}>{LEVEL_LABEL[card.level]}</StatusDot>}
    >
      <Panel>
        <Metric
          label="Last mail sync"
          value={
            row.activeMailboxes === 0 && !row.lastMailSyncAt ? 'No mailbox' : opsAgo(row.lastMailSyncAt, now)
          }
          level={metrics.mailSync}
        />
        <Metric
          label="Queue"
          value={
            row.queue.depth === 0 ? 'Empty' : `${row.queue.depth} · oldest ${opsAgo(row.queue.oldestAt, now)}`
          }
          level={metrics.queue}
        />
        <Metric
          label="Failed jobs, 24 h"
          value={row.failedJobs24h === 0 ? '0' : `${row.failedJobs24h} · ${row.topFailedJob ?? ''}`}
          level={metrics.failedJobs}
        />
        <Metric
          label="AI errors, 15 min / 24 h"
          value={`${percent(row.ai15m.errors, row.ai15m.calls)} / ${percent(row.ai24h.errors, row.ai24h.calls)}`}
          level={metrics.aiErrors}
        />
        <Metric
          label="AI spend this month"
          value={
            card.budgetUsd ? `${usd(row.spendMonthUsd)} of ${usd(card.budgetUsd)}` : usd(row.spendMonthUsd)
          }
          level={metrics.aiBudget}
        />
        {share !== null ? (
          <div className="ops-ctl-form">
            <Progress value={Math.min(100, Math.round(share * 100))} label="AI budget used" />
          </div>
        ) : null}
        <Metric
          label="Approvals pending"
          value={
            row.pendingApprovals === 0
              ? '0'
              : `${row.pendingApprovals} · oldest ${opsAgo(row.oldestPendingAt, now)}`
          }
          level={metrics.approvals}
        />
        <Metric
          label="Needs review"
          value={`${row.needsReview.messages} messages · ${row.needsReview.documents} documents`}
          level={metrics.needsReview}
        />
        <Metric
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
        <Metric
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
      </Panel>
    </Section>
  );
}
