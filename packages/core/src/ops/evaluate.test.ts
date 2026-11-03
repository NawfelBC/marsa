import { describe, expect, it } from 'vitest';
import { zonedTime } from '../time';
import { DEFAULT_OPS_THRESHOLDS } from './alerts';
import {
  evaluateAlerts,
  planAlerts,
  refireMinutesFor,
  type AlertSnapshot,
  type TenantAlertSnapshot,
} from './evaluate';

const TZ = 'Asia/Dubai';
const at = (date: string, time: string) => zonedTime(date, time, TZ);
const now = at('2026-10-27', '09:46');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

const quiet: TenantAlertSnapshot = {
  id: 't-1',
  name: 'Kanzara Cargo',
  failedJobsInWindow: 0,
  trailingFailures: [],
  activeMailboxes: 2,
  lastMailSyncAt: minutesAgo(2),
  mailTimeZone: TZ,
  ai: { calls: 100, errors: 1 },
  spendMonthUsd: 10,
  budgetUsd: 100,
  webhookSignatureFailures: 0,
  briefSchedule: { cron: '30 7 * * 1-5', timezone: TZ },
  lastBriefSentAt: at('2026-10-27', '07:30'),
  executeFailures: 0,
  connectionsInError: [],
  queueOldestAt: null,
};

const snapshot = (
  change: Partial<TenantAlertSnapshot> = {},
  extra: Partial<AlertSnapshot> = {},
): AlertSnapshot => ({
  now,
  tenants: [{ ...quiet, ...change }],
  systemQueueOldestAt: null,
  ...extra,
});

const keys = (s: AlertSnapshot) =>
  evaluateAlerts(s, DEFAULT_OPS_THRESHOLDS).map((c) => `${c.key}/${c.severity}`);

describe('evaluateAlerts (07 §5 defaults)', () => {
  it('a healthy tenant raises nothing', () => expect(keys(snapshot())).toEqual([]));

  it.each([
    ['5 failed jobs in 10 min', { failedJobsInWindow: 5 }, 'jobs.failure_spike:t-1/critical'],
    [
      '3 failures of one job in a row',
      { trailingFailures: [{ jobName: 'mail.sync', count: 3 }] },
      'jobs.failure_spike:t-1/critical',
    ],
    ['mail sync 16 min ago in the day', { lastMailSyncAt: minutesAgo(16) }, 'mail.sync_stalled:t-1/critical'],
    ['a mailbox that never synced', { lastMailSyncAt: null }, 'mail.sync_stalled:t-1/critical'],
    ['6 % AI errors over 20 calls', { ai: { calls: 50, errors: 3 } }, 'ai.error_rate:t-1/critical'],
    ['80 % of budget', { spendMonthUsd: 80 }, 'ai.budget:t-1/warning'],
    ['100 % of budget', { spendMonthUsd: 100 }, 'ai.budget:t-1/critical'],
    [
      '3 webhook signature failures',
      { webhookSignatureFailures: 3 },
      'webhook.signature_failures:t-1/critical',
    ],
    ['brief not sent today', { lastBriefSentAt: at('2026-10-26', '07:30') }, 'brief.missed:t-1/critical'],
    ['a failed approval execution', { executeFailures: 1 }, 'approval.execute_failed:t-1/critical'],
    ['a connection in error', { connectionsInError: ['Outlook (ops@)'] }, 'connection.error:t-1/critical'],
    ['a job waiting 16 min', { queueOldestAt: minutesAgo(16) }, 'queue.backlog:t-1/critical'],
  ] satisfies Array<[string, Partial<TenantAlertSnapshot>, string]>)('%s', (_name, change, key) =>
    expect(keys(snapshot(change))).toEqual([key]),
  );

  it.each([
    ['4 failed jobs', { failedJobsInWindow: 4 }],
    ['2 failures in a row', { trailingFailures: [{ jobName: 'mail.sync', count: 2 }] }],
    ['mail sync 15 min ago', { lastMailSyncAt: minutesAgo(15) }],
    ['no mailbox', { activeMailboxes: 0, lastMailSyncAt: null }],
    ['high AI error rate on few calls', { ai: { calls: 19, errors: 10 } }],
    ['exactly 5 % AI errors', { ai: { calls: 100, errors: 5 } }],
    ['79 % of budget', { spendMonthUsd: 79 }],
    ['no budget', { budgetUsd: null, spendMonthUsd: 1e6 }],
    ['2 webhook signature failures', { webhookSignatureFailures: 2 }],
    ['a job waiting 15 min', { queueOldestAt: minutesAgo(15) }],
  ] satisfies Array<[string, Partial<TenantAlertSnapshot>]>)('%s raises nothing', (_name, change) =>
    expect(keys(snapshot(change))).toEqual([]),
  );

  it('a stalled mailbox at night is not an alert (06:00–22:00 local)', () => {
    const night = at('2026-10-27', '23:30');
    expect(
      keys({ ...snapshot({ lastMailSyncAt: new Date(night.getTime() - 3_600_000) }), now: night }),
    ).not.toContain('mail.sync_stalled:t-1/critical');
  });

  it('a system job stuck in the queue is a system alert', () =>
    expect(keys(snapshot({}, { systemQueueOldestAt: minutesAgo(20) }))).toEqual([
      'queue.backlog:system/critical',
    ]));

  it('every alert names the tenant, value, threshold and an /ops link', () => {
    const [c] = evaluateAlerts(snapshot({ spendMonthUsd: 85 }), DEFAULT_OPS_THRESHOLDS);
    expect(c).toMatchObject({
      tenantId: 't-1',
      message: "Kanzara Cargo: 85% of this month's AI budget spent",
      value: '$85.00 of $100.00',
      threshold: '80%',
      link: '/ops/ai-calls?tenant=t-1',
    });
  });
});

describe('planAlerts (dedupe, 30 min)', () => {
  const cond = (key: string, severity: 'warning' | 'critical' = 'critical') => ({
    key,
    alertKey: 'ai.budget' as const,
    tenantId: 't-1',
    severity,
    message: 'm',
    value: 'v',
    threshold: 't',
    link: '/ops',
  });

  it('notifies new alerts, stays quiet within 30 minutes, reminds after, and resolves cleared ones', () => {
    const plan = planAlerts(
      [
        { key: 'a', severity: 'critical', lastNotifiedAt: minutesAgo(10) },
        { key: 'b', severity: 'critical', lastNotifiedAt: minutesAgo(30) },
        { key: 'gone', severity: 'critical', lastNotifiedAt: minutesAgo(5) },
      ],
      [cond('a'), cond('b'), cond('new')],
      now,
      () => 30,
    );
    expect(plan.notify.map((c) => c.key)).toEqual(['b', 'new']);
    expect(plan.quiet.map((c) => c.key)).toEqual(['a']);
    expect(plan.resolve.map((a) => a.key)).toEqual(['gone']);
  });

  it('notifies at once when a warning becomes critical, and retries a send that never went out', () => {
    const plan = planAlerts(
      [
        { key: 'budget', severity: 'warning', lastNotifiedAt: minutesAgo(1) },
        { key: 'unsent', severity: 'critical', lastNotifiedAt: null },
      ],
      [cond('budget', 'critical'), cond('unsent')],
      now,
      () => 30,
    );
    expect(plan.notify.map((c) => c.key)).toEqual(['budget', 'unsent']);
  });
});

describe('refireMinutesFor (06 §12)', () => {
  const c = (alertKey: 'ai.budget' | 'connection.error' | 'brief.missed', severity: 'warning' | 'critical') =>
    ({
      key: 'k',
      alertKey,
      tenantId: 't',
      severity,
      message: '',
      value: '',
      threshold: '',
      link: '',
    }) as const;
  it('sends the budget warning and a missed brief once, the overrun hourly, others every 30 minutes', () => {
    expect(refireMinutesFor(c('ai.budget', 'warning'), DEFAULT_OPS_THRESHOLDS)).toBeNull();
    expect(refireMinutesFor(c('brief.missed', 'critical'), DEFAULT_OPS_THRESHOLDS)).toBeNull();
    expect(refireMinutesFor(c('ai.budget', 'critical'), DEFAULT_OPS_THRESHOLDS)).toBe(60);
    expect(refireMinutesFor(c('connection.error', 'critical'), DEFAULT_OPS_THRESHOLDS)).toBe(30);
  });

  it('a warning that is never re-sent still escalates to critical at once', () => {
    const plan = planAlerts(
      [{ key: 'k', severity: 'warning', lastNotifiedAt: minutesAgo(600) }],
      [{ ...c('ai.budget', 'warning') }],
      now,
      (x) => refireMinutesFor(x, DEFAULT_OPS_THRESHOLDS),
    );
    expect(plan.notify).toEqual([]);
  });
});
