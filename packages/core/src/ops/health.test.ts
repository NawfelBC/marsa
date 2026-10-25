import { describe, expect, it } from 'vitest';
import { zonedTime } from '../time';
import { DEFAULT_OPS_THRESHOLDS, opsThresholds } from './alerts';
import {
  bandLevel,
  businessMinutesBetween,
  tenantHealth,
  workdayMinutes,
  type TenantHealthInput,
  type Workweek,
} from './health';

const TZ = 'Asia/Dubai';
const at = (date: string, time: string) => zonedTime(date, time, TZ);
// 2026-10-27 is a Tuesday; the UAE week is Monday to Friday.
const week: Workweek = {
  timeZone: TZ,
  workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
  workdayStart: '07:00',
  workdayEnd: '19:00',
  publicHolidays: ['2026-12-02'],
};

describe('bandLevel ("more than" thresholds)', () => {
  it.each([
    [3, 'ok'],
    [4, 'warn'],
    [10, 'warn'],
    [11, 'bad'],
    [null, 'ok'],
  ] as const)('%s failed jobs → %s', (value, level) =>
    expect(bandLevel(value, DEFAULT_OPS_THRESHOLDS.overview.failedJobs24h)).toBe(level),
  );
});

describe('businessMinutesBetween', () => {
  it.each([
    ['inside one working day', at('2026-10-27', '09:00'), at('2026-10-27', '11:30'), 150],
    ['before opening counts nothing', at('2026-10-27', '05:00'), at('2026-10-27', '07:30'), 30],
    ['overnight skips the closed hours', at('2026-10-27', '18:00'), at('2026-10-28', '08:00'), 120],
    ['a weekend counts nothing', at('2026-10-30', '18:00'), at('2026-11-02', '07:30'), 90],
    ['a public holiday counts nothing', at('2026-12-01', '18:00'), at('2026-12-03', '08:00'), 120],
    ['end before start', at('2026-10-27', '12:00'), at('2026-10-27', '11:00'), 0],
  ])('%s', (_name, start, end, minutes) => expect(businessMinutesBetween(start, end, week)).toBe(minutes));

  it('one working day is the workday length', () => expect(workdayMinutes(week)).toBe(720));
});

const quiet: TenantHealthInput = {
  mailSyncMinutes: 1,
  queueOldestMinutes: 0,
  failedJobs24h: 0,
  ai15m: { calls: 40, errors: 0 },
  ai24h: { calls: 900, errors: 3 },
  spendUsd: 10,
  budgetUsd: 100,
  approvalOldestBusinessMinutes: 30,
  needsReview: 2,
  briefMissed: false,
  connectionErrors: 0,
};

describe('tenantHealth', () => {
  it('a quiet tenant is green', () =>
    expect(tenantHealth(quiet, DEFAULT_OPS_THRESHOLDS, week).level).toBe('ok'));

  it.each([
    ['mail sync 6 min ago', { mailSyncMinutes: 6 }, 'mailSync', 'warn'],
    ['mail sync 16 min ago', { mailSyncMinutes: 16 }, 'mailSync', 'bad'],
    ['no mailbox', { mailSyncMinutes: null }, 'mailSync', 'ok'],
    ['3 % AI errors in 15 min', { ai15m: { calls: 100, errors: 3 } }, 'aiErrors', 'warn'],
    ['6 % AI errors over 24 h', { ai24h: { calls: 100, errors: 6 } }, 'aiErrors', 'bad'],
    ['no AI calls', { ai15m: { calls: 0, errors: 0 }, ai24h: { calls: 0, errors: 0 } }, 'aiErrors', 'ok'],
    ['85 % of budget', { spendUsd: 85 }, 'aiBudget', 'warn'],
    ['exactly the budget', { spendUsd: 100 }, 'aiBudget', 'bad'],
    ['no budget set', { budgetUsd: null, spendUsd: 1e6 }, 'aiBudget', 'ok'],
    ['approval 5 business hours old', { approvalOldestBusinessMinutes: 300 }, 'approvals', 'warn'],
    ['approval over a business day old', { approvalOldestBusinessMinutes: 721 }, 'approvals', 'bad'],
    ['26 items to review', { needsReview: 26 }, 'needsReview', 'bad'],
    ['missed brief', { briefMissed: true }, 'brief', 'bad'],
    ['a connection in error', { connectionErrors: 1 }, 'connections', 'bad'],
    ['queue waiting 20 min', { queueOldestMinutes: 20 }, 'queue', 'bad'],
  ] as const)('%s', (_name, change, key, level) => {
    const health = tenantHealth({ ...quiet, ...change }, DEFAULT_OPS_THRESHOLDS, week);
    expect(health.metrics[key]).toBe(level);
    expect(health.level).toBe(level);
  });

  it('applies threshold overrides', () => {
    const strict = opsThresholds({ overview: { needsReview: { amber: 1 } } });
    expect(strict.overview.needsReview).toEqual({ amber: 1, red: 25 });
    expect(strict.overview.failedJobs24h).toEqual(DEFAULT_OPS_THRESHOLDS.overview.failedJobs24h);
    expect(tenantHealth(quiet, strict, week).metrics.needsReview).toBe('warn');
  });
});
