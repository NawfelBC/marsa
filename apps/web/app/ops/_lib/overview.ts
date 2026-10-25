import 'server-only';
import { DEFAULT_RULES, parseRules } from '@marsa/core/rules';
import {
  DEFAULT_MONTHLY_AI_BUDGET_USD,
  opsThresholds,
  type DeepPartial,
  type OpsThresholds,
} from '@marsa/core/ops/alerts';
import {
  briefMissed,
  businessMinutesBetween,
  tenantHealth,
  type HealthKey,
  type HealthLevel,
  type Workweek,
} from '@marsa/core/ops/health';
import type { opsConsoleRepo } from '@marsa/db';
import { env } from '@/lib/server';

// Turns the overview's raw figures into each tenant's status (07 §4.1, thresholds in core).

export function thresholds(): OpsThresholds {
  return opsThresholds(env().OPS_THRESHOLDS_JSON as DeepPartial<OpsThresholds> | undefined);
}

function workweekOf(row: opsConsoleRepo.TenantOverviewRow): Workweek {
  const parsed = parseRules(row.settings);
  const general = parsed.ok ? parsed.rules.general : DEFAULT_RULES.general;
  return {
    // The tenant's own zone unless its settings say otherwise.
    timeZone: parsed.ok && row.settings.general ? general.timezone : row.timezone,
    workingDays: general.workingDays,
    workdayStart: general.workdayStart,
    workdayEnd: general.workdayEnd,
    publicHolidays: general.publicHolidays,
  };
}

const minutesSince = (date: Date, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));

export interface TenantCard {
  row: opsConsoleRepo.TenantOverviewRow;
  level: HealthLevel;
  metrics: Record<HealthKey, HealthLevel>;
  approvalOldestBusinessMinutes: number | null;
  briefMissed: boolean;
  budgetUsd: number | null;
}

export function tenantCards(
  rows: opsConsoleRepo.TenantOverviewRow[],
  now: Date,
  t: OpsThresholds,
): TenantCard[] {
  return rows.map((row) => {
    const week = workweekOf(row);
    const budget =
      typeof row.aiConfig.monthlyBudgetUsd === 'number'
        ? row.aiConfig.monthlyBudgetUsd
        : DEFAULT_MONTHLY_AI_BUDGET_USD;
    const approvalMinutes = row.oldestPendingAt
      ? businessMinutesBetween(row.oldestPendingAt, now, week)
      : null;
    const missed = row.briefSchedule
      ? briefMissed({
          cron: row.briefSchedule.cron,
          timeZone: row.briefSchedule.timezone,
          now,
          lastSentAt: row.lastBriefSentAt,
          graceMinutes: t.alerts.briefMissedMinutes,
        })
      : false;
    const health = tenantHealth(
      {
        // A mailbox that never synced counts as stalled for as long as it has existed.
        mailSyncMinutes:
          row.activeMailboxes === 0
            ? null
            : row.lastMailSyncAt
              ? minutesSince(row.lastMailSyncAt, now)
              : Infinity,
        queueOldestMinutes: row.queue.oldestAt ? minutesSince(row.queue.oldestAt, now) : null,
        failedJobs24h: row.failedJobs24h,
        ai15m: row.ai15m,
        ai24h: row.ai24h,
        spendUsd: row.spendMonthUsd,
        budgetUsd: budget,
        approvalOldestBusinessMinutes: approvalMinutes,
        needsReview: row.needsReview.messages + row.needsReview.documents,
        briefMissed: missed,
        connectionErrors: row.connections.filter((c) => c.status === 'error').length,
      },
      t,
      week,
    );
    return {
      row,
      ...health,
      approvalOldestBusinessMinutes: approvalMinutes,
      briefMissed: missed,
      budgetUsd: budget,
    };
  });
}

export const LEVEL_TONE = { ok: 'ok', warn: 'warn', bad: 'crit' } as const;
export const LEVEL_LABEL = { ok: 'Healthy', warn: 'Needs a look', bad: 'Problem' } as const;
