import { localParts } from '../time';
import type { OpsThresholds } from './alerts';
import { briefMissed } from './health';

// Operator alerts (07 §5): which conditions hold now, and what to send given what was already sent.
// Pure: the worker's ops.alerts_check job gathers the snapshot, applies the plan and sends.

export type AlertKey =
  | 'jobs.failure_spike'
  | 'mail.sync_stalled'
  | 'ai.error_rate'
  | 'ai.budget'
  | 'webhook.signature_failures'
  | 'brief.missed'
  | 'approval.execute_failed'
  | 'connection.error'
  | 'queue.backlog';

export type AlertSeverity = 'warning' | 'critical';

export interface TenantAlertSnapshot {
  id: string;
  name: string;
  /** Failed jobs in the failure-spike window. */
  failedJobsInWindow: number;
  /** For each job name, how many of its latest finished runs failed in a row. */
  trailingFailures: Array<{ jobName: string; count: number }>;
  activeMailboxes: number;
  lastMailSyncAt: Date | null;
  mailTimeZone: string;
  /** AI calls and errors in the AI error-rate window. */
  ai: { calls: number; errors: number };
  spendMonthUsd: number;
  budgetUsd: number | null;
  webhookSignatureFailures: number;
  briefSchedule: { cron: string; timezone: string } | null;
  lastBriefSentAt: Date | null;
  /** approval.execute runs that failed after their last retry, recently. */
  executeFailures: number;
  connectionsInError: string[];
  queueOldestAt: Date | null;
}

export interface AlertSnapshot {
  now: Date;
  tenants: TenantAlertSnapshot[];
  /** Oldest queued job that belongs to no tenant. */
  systemQueueOldestAt: Date | null;
}

export interface AlertCondition {
  /** alertKey + subject: one alert per tenant (or "system"). */
  key: string;
  alertKey: AlertKey;
  tenantId: string | null;
  severity: AlertSeverity;
  message: string;
  value: string;
  threshold: string;
  /** The /ops page to look at. */
  link: string;
}

const minutesBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / 60_000);

export function evaluateAlerts(s: AlertSnapshot, t: OpsThresholds): AlertCondition[] {
  const a = t.alerts;
  const out: AlertCondition[] = [];
  const add = (c: Omit<AlertCondition, 'key'>) =>
    out.push({ ...c, key: `${c.alertKey}:${c.tenantId ?? 'system'}` });

  for (const tenant of s.tenants) {
    const base = { tenantId: tenant.id };
    const worstRun = tenant.trailingFailures.reduce<{ jobName: string; count: number } | null>(
      (max, r) => (!max || r.count > max.count ? r : max),
      null,
    );
    if (
      tenant.failedJobsInWindow >= a.failureSpike.failures ||
      (worstRun && worstRun.count >= a.failureSpike.consecutiveSameJob)
    ) {
      add({
        ...base,
        alertKey: 'jobs.failure_spike',
        severity: 'critical',
        message:
          worstRun && worstRun.count >= a.failureSpike.consecutiveSameJob
            ? `${tenant.name}: ${worstRun.jobName} failed ${worstRun.count} times in a row`
            : `${tenant.name}: ${tenant.failedJobsInWindow} jobs failed in ${a.failureSpike.windowMinutes} minutes`,
        value: `${tenant.failedJobsInWindow} failed, ${worstRun?.count ?? 0} in a row`,
        threshold: `${a.failureSpike.failures} in ${a.failureSpike.windowMinutes} min or ${a.failureSpike.consecutiveSameJob} in a row`,
        link: `/ops/jobs?tab=failed&tenant=${tenant.id}`,
      });
    }

    if (tenant.activeMailboxes > 0) {
      const hour = localParts(s.now, tenant.mailTimeZone).hour;
      const awake = hour >= a.mailSyncActiveHours.from && hour < a.mailSyncActiveHours.to;
      const stalledFor = tenant.lastMailSyncAt ? minutesBetween(tenant.lastMailSyncAt, s.now) : null;
      if (awake && (stalledFor === null || stalledFor > a.mailSyncStalledMinutes)) {
        add({
          ...base,
          alertKey: 'mail.sync_stalled',
          severity: 'critical',
          message: `${tenant.name}: no successful mail sync ${stalledFor === null ? 'yet' : `for ${stalledFor} minutes`}`,
          value: stalledFor === null ? 'never' : `${stalledFor} min`,
          threshold: `${a.mailSyncStalledMinutes} min`,
          link: `/ops?tenant=${tenant.id}`,
        });
      }
    }

    if (
      tenant.ai.calls >= a.aiErrorRate.minCalls &&
      tenant.ai.errors / tenant.ai.calls > a.aiErrorRate.rate
    ) {
      const rate = Math.round((tenant.ai.errors / tenant.ai.calls) * 1000) / 10;
      add({
        ...base,
        alertKey: 'ai.error_rate',
        severity: 'critical',
        message: `${tenant.name}: ${rate}% of AI calls failed in the last ${a.aiErrorRate.windowMinutes} minutes`,
        value: `${rate}% of ${tenant.ai.calls}`,
        threshold: `${a.aiErrorRate.rate * 100}% with ${a.aiErrorRate.minCalls}+ calls`,
        link: `/ops/ai-calls?error=any&tenant=${tenant.id}`,
      });
    }

    if (tenant.budgetUsd && tenant.budgetUsd > 0) {
      const share = tenant.spendMonthUsd / tenant.budgetUsd;
      if (share >= a.aiBudget.warning) {
        const critical = share >= a.aiBudget.critical;
        add({
          ...base,
          alertKey: 'ai.budget',
          severity: critical ? 'critical' : 'warning',
          message: `${tenant.name}: ${Math.round(share * 100)}% of this month's AI budget spent`,
          value: `$${tenant.spendMonthUsd.toFixed(2)} of $${tenant.budgetUsd.toFixed(2)}`,
          threshold: critical ? `${a.aiBudget.critical * 100}%` : `${a.aiBudget.warning * 100}%`,
          link: `/ops/ai-calls?tenant=${tenant.id}`,
        });
      }
    }

    if (tenant.webhookSignatureFailures >= a.webhookSignatureFailures.failures) {
      add({
        ...base,
        alertKey: 'webhook.signature_failures',
        severity: 'critical',
        message: `${tenant.name}: ${tenant.webhookSignatureFailures} webhook signature failures in ${a.webhookSignatureFailures.windowMinutes} minutes`,
        value: String(tenant.webhookSignatureFailures),
        threshold: `${a.webhookSignatureFailures.failures} in ${a.webhookSignatureFailures.windowMinutes} min`,
        link: `/ops/errors?tenant=${tenant.id}`,
      });
    }

    if (
      tenant.briefSchedule &&
      briefMissed({
        cron: tenant.briefSchedule.cron,
        timeZone: tenant.briefSchedule.timezone,
        now: s.now,
        lastSentAt: tenant.lastBriefSentAt,
        graceMinutes: a.briefMissedMinutes,
      })
    ) {
      add({
        ...base,
        alertKey: 'brief.missed',
        severity: 'critical',
        message: `${tenant.name}: today's morning brief was not sent`,
        value: 'not sent',
        threshold: `${a.briefMissedMinutes} min after the scheduled time`,
        link: `/ops/jobs?name=brief.compose_and_send&tenant=${tenant.id}`,
      });
    }

    if (tenant.executeFailures > 0) {
      add({
        ...base,
        alertKey: 'approval.execute_failed',
        severity: 'critical',
        message: `${tenant.name}: ${tenant.executeFailures} approved ${tenant.executeFailures === 1 ? 'action' : 'actions'} failed to execute after the last retry`,
        value: String(tenant.executeFailures),
        threshold: 'any',
        link: `/ops/jobs?tab=failed&name=approval.execute&tenant=${tenant.id}`,
      });
    }

    if (tenant.connectionsInError.length > 0) {
      add({
        ...base,
        alertKey: 'connection.error',
        severity: 'critical',
        message: `${tenant.name}: ${tenant.connectionsInError.join(', ')} ${tenant.connectionsInError.length === 1 ? 'is' : 'are'} in error`,
        value: tenant.connectionsInError.join(', '),
        threshold: 'any',
        link: `/ops/tenants/${tenant.id}`,
      });
    }

    if (tenant.queueOldestAt && minutesBetween(tenant.queueOldestAt, s.now) > a.queueBacklogMinutes) {
      add({
        ...base,
        alertKey: 'queue.backlog',
        severity: 'critical',
        message: `${tenant.name}: a job has waited ${minutesBetween(tenant.queueOldestAt, s.now)} minutes in the queue`,
        value: `${minutesBetween(tenant.queueOldestAt, s.now)} min`,
        threshold: `${a.queueBacklogMinutes} min`,
        link: `/ops/jobs?tab=queued&tenant=${tenant.id}`,
      });
    }
  }

  if (s.systemQueueOldestAt && minutesBetween(s.systemQueueOldestAt, s.now) > a.queueBacklogMinutes) {
    add({
      tenantId: null,
      alertKey: 'queue.backlog',
      severity: 'critical',
      message: `A system job has waited ${minutesBetween(s.systemQueueOldestAt, s.now)} minutes in the queue`,
      value: `${minutesBetween(s.systemQueueOldestAt, s.now)} min`,
      threshold: `${a.queueBacklogMinutes} min`,
      link: '/ops/jobs?tab=queued',
    });
  }
  return out;
}

export interface StoredAlert {
  key: string;
  severity: AlertSeverity;
  lastNotifiedAt: Date | null;
}

export interface AlertPlan {
  /** New alerts, alerts due for a reminder, alerts that became critical, and earlier failed sends. */
  notify: AlertCondition[];
  /** Still active, nothing to send. */
  quiet: AlertCondition[];
  /** Active alerts whose condition no longer holds: send "resolved". */
  resolve: StoredAlert[];
}

/**
 * How often an active alert is sent again: every 30 minutes by default (07 §5); the budget warning
 * once, and the budget overrun hourly (06 §12). null means never again while it stays active.
 * A missed brief is sent once: it cannot be un-missed that day, so reminders only add noise (B226).
 */
export function refireMinutesFor(c: AlertCondition, t: OpsThresholds): number | null {
  if (c.alertKey === 'brief.missed') return null;
  if (c.alertKey === 'ai.budget')
    return c.severity === 'warning' ? null : t.alerts.aiBudget.criticalRefireMinutes;
  return t.alerts.refireMinutes;
}

/** Deduplication (07 §5): an active alert re-fires at most once per its refire window. */
export function planAlerts(
  active: StoredAlert[],
  conditions: AlertCondition[],
  now: Date,
  refireMinutes: (c: AlertCondition) => number | null,
): AlertPlan {
  const byKey = new Map(active.map((a) => [a.key, a]));
  const current = new Set(conditions.map((c) => c.key));
  const plan: AlertPlan = { notify: [], quiet: [], resolve: active.filter((a) => !current.has(a.key)) };
  for (const c of conditions) {
    const stored = byKey.get(c.key);
    const escalated = stored?.severity === 'warning' && c.severity === 'critical';
    const every = refireMinutes(c);
    const due =
      !stored ||
      !stored.lastNotifiedAt ||
      escalated ||
      (every !== null && now.getTime() - stored.lastNotifiedAt.getTime() >= every * 60_000);
    (due ? plan.notify : plan.quiet).push(c);
  }
  return plan;
}
