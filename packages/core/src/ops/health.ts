import type { Weekday } from '../enums';
import { addDays, localDateString, weekdayOf, zonedTime } from '../time';
import type { Band, OpsThresholds } from './alerts';

// The operator overview's status per tenant (07 §4.1): each metric is ok, amber or red against the
// thresholds, and the tenant's dot is the worst of them.

export type HealthLevel = 'ok' | 'warn' | 'bad';

export function bandLevel(value: number | null, band: Band): HealthLevel {
  if (value === null) return 'ok';
  if (value > band.red) return 'bad';
  if (value > band.amber) return 'warn';
  return 'ok';
}

export function worstLevel(levels: HealthLevel[]): HealthLevel {
  if (levels.includes('bad')) return 'bad';
  if (levels.includes('warn')) return 'warn';
  return 'ok';
}

export interface Workweek {
  timeZone: string;
  workingDays: Weekday[];
  workdayStart: string;
  workdayEnd: string;
  publicHolidays: string[];
}

/** Length of one working day in minutes. */
export function workdayMinutes(week: Pick<Workweek, 'workdayStart' | 'workdayEnd'>): number {
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return minutes(week.workdayEnd) - minutes(week.workdayStart);
}

/**
 * Working minutes between two instants in the tenant's week: only working days that are not public
 * holidays, only between workdayStart and workdayEnd. Looks back at most 60 days.
 */
export function businessMinutesBetween(start: Date, end: Date, week: Workweek): number {
  if (end <= start) return 0;
  let day = localDateString(start, week.timeZone);
  const last = localDateString(end, week.timeZone);
  let total = 0;
  for (let i = 0; i < 61 && day <= last; i++, day = addDays(day, 1)) {
    if (!week.workingDays.includes(weekdayOf(day)) || week.publicHolidays.includes(day)) continue;
    const open = zonedTime(day, week.workdayStart, week.timeZone).getTime();
    const close = zonedTime(day, week.workdayEnd, week.timeZone).getTime();
    const from = Math.max(open, start.getTime());
    const to = Math.min(close, end.getTime());
    if (to > from) total += (to - from) / 60_000;
  }
  return Math.floor(total);
}

export interface TenantHealthInput {
  /** Minutes since the last successful mail sync; null when the tenant has no mailbox. */
  mailSyncMinutes: number | null;
  queueOldestMinutes: number | null;
  failedJobs24h: number;
  ai15m: { calls: number; errors: number };
  ai24h: { calls: number; errors: number };
  spendUsd: number;
  budgetUsd: number | null;
  /** Business minutes the oldest pending approval has waited; null when none is pending. */
  approvalOldestBusinessMinutes: number | null;
  needsReview: number;
  /** A brief was due today and has not been sent. */
  briefMissed: boolean;
  connectionErrors: number;
}

export type HealthKey =
  | 'mailSync'
  | 'queue'
  | 'failedJobs'
  | 'aiErrors'
  | 'aiBudget'
  | 'approvals'
  | 'needsReview'
  | 'brief'
  | 'connections';

export const errorRate = (a: { calls: number; errors: number }): number | null =>
  a.calls === 0 ? null : a.errors / a.calls;

export function tenantHealth(
  input: TenantHealthInput,
  thresholds: OpsThresholds,
  week: Pick<Workweek, 'workdayStart' | 'workdayEnd'>,
): { level: HealthLevel; metrics: Record<HealthKey, HealthLevel> } {
  const o = thresholds.overview;
  const approvalBand: Band = {
    amber: o.approvalOldest.amberBusinessMinutes,
    red: o.approvalOldest.redBusinessDays * workdayMinutes(week),
  };
  const rates = [errorRate(input.ai15m), errorRate(input.ai24h)];
  const metrics: Record<HealthKey, HealthLevel> = {
    mailSync: bandLevel(input.mailSyncMinutes, o.mailSyncMinutes),
    queue: bandLevel(input.queueOldestMinutes, o.queueOldestMinutes),
    failedJobs: bandLevel(input.failedJobs24h, o.failedJobs24h),
    aiErrors: worstLevel(rates.map((r) => bandLevel(r, o.aiErrorRate))),
    // Spending exactly the budget is already red ("> 100 %" reads as "at or over" for money).
    aiBudget:
      input.budgetUsd && input.budgetUsd > 0
        ? input.spendUsd >= input.budgetUsd * o.aiBudgetShare.red
          ? 'bad'
          : bandLevel(input.spendUsd / input.budgetUsd, o.aiBudgetShare)
        : 'ok',
    approvals: bandLevel(input.approvalOldestBusinessMinutes, approvalBand),
    needsReview: bandLevel(input.needsReview, o.needsReview),
    brief: input.briefMissed ? 'bad' : 'ok',
    connections: input.connectionErrors > 0 ? 'bad' : 'ok',
  };
  return { level: worstLevel(Object.values(metrics)), metrics };
}
