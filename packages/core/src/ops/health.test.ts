import { describe, expect, it } from 'vitest';
import { zonedTime } from '../time';
import { DEFAULT_OPS_THRESHOLDS, opsThresholds } from './alerts';
import {
  bandLevel,
  briefCron,
  briefMissed,
  cronTimeOn,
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

describe('cronTimeOn', () => {
  it.each([
    ['30 7 * * 1-5', '2026-10-27', '07:30'],
    ['30 7 * * 1-5', '2026-10-31', null],
    ['0 6 * * 1', '2026-10-26', '06:00'],
    ['0 6 * * 1', '2026-10-27', null],
    ['5 9 * * *', '2026-10-31', '09:05'],
    ['0 6 * * 0,6', '2026-11-01', '06:00'],
    ['0 6 * * 7', '2026-11-01', '06:00'],
    ['*/5 * * * *', '2026-10-27', null],
    ['0 6 1 * *', '2026-10-27', null],
    ['99 6 * * *', '2026-10-27', null],
    ['nonsense', '2026-10-27', null],
  ])('%s on %s → %s', (cron, date, time) => expect(cronTimeOn(cron, date)).toBe(time));
});

describe('briefMissed', () => {
  const base = { cron: '30 7 * * 1-5', timeZone: TZ, graceMinutes: 15 };
  it.each([
    ['before the grace period ends', at('2026-10-27', '07:44'), null, false],
    ['after the grace period, nothing sent', at('2026-10-27', '07:46'), null, true],
    ['sent yesterday only', at('2026-10-27', '09:00'), at('2026-10-26', '07:30'), true],
    ['sent today', at('2026-10-27', '09:00'), at('2026-10-27', '07:31'), false],
    ['not a brief day', at('2026-10-31', '09:00'), null, false],
  ])('%s', (_name, now, lastSentAt, missed) =>
    expect(briefMissed({ ...base, now, lastSentAt })).toBe(missed),
  );
});

describe("briefCron (brief.missed from the tenant's own brief settings)", () => {
  const brief = { enabled: true, time: '07:30', days: ['mon', 'tue', 'wed', 'thu', 'fri'] };
  it('is the brief time on its days, and nothing when off or on a public holiday', () => {
    expect(briefCron(brief, [], '2026-11-02')).toBe('30 7 * * 1,2,3,4,5');
    expect(briefCron({ ...brief, days: ['sun', 'mon', 'tue', 'wed', 'thu'] }, [], '2026-11-02')).toBe(
      '30 7 * * 0,1,2,3,4',
    );
    expect(briefCron({ ...brief, enabled: false }, [], '2026-11-02')).toBeNull();
    expect(briefCron(brief, ['2026-12-02'], '2026-12-02')).toBeNull();
  });

  it('a brief not sent 30 minutes after its time is missed', () => {
    const cron = briefCron(brief, [], '2026-11-02')!;
    const missed = (now: string, lastSentAt: Date | null) =>
      briefMissed({ cron, timeZone: 'Asia/Dubai', now: new Date(now), lastSentAt, graceMinutes: 30 });
    expect(missed('2026-11-02T04:10:00Z', null)).toBe(true); // 08:10 Dubai, Monday
    expect(missed('2026-11-02T03:50:00Z', null)).toBe(false);
    expect(missed('2026-11-02T04:10:00Z', new Date('2026-11-02T03:31:00Z'))).toBe(false);
  });
});
