import { describe, expect, it } from 'vitest';
import {
  beforeAfter,
  durationText,
  lastMonthStart,
  parsePeriod,
  periodEnd,
  periodLabel,
  periodSlug,
  reportMetrics,
  reportPeriods,
} from './reports';
import { DEFAULT_RULES } from './rules';

describe('report numbers (02 §2.12)', () => {
  it('durations read as the mockup', () => {
    expect([durationText(12_000), durationText(840), durationText(7_200)]).toEqual([
      '3 h 20 min',
      '14 min',
      '2 h',
    ]);
  });

  it('builds the Before and after table of the mockup', () => {
    const rows = beforeAfter(
      {
        medianFirstReplySeconds: 840,
        answeredSameDayPercent: 97,
        followedUpPercent: 100,
        documentErrorsCaught: 19,
        invoicesCheckedPercent: 100,
      },
      {
        medianFirstReplySeconds: 12_000,
        answeredSameDayPercent: 61,
        followedUpPercent: 12,
        documentErrorsCaught: 'not_measured',
        invoicesCheckedPercent: 'spot_checks',
      },
    );
    expect(rows.map((r) => [r.label, r.before, r.now, r.change])).toEqual([
      ['Median first reply to a quote request', '3 h 20 min', '14 min', '14× faster'],
      ['Quote requests answered the same day', '61%', '97%', '+36 points'],
      ['Quotes followed up', '12%', '100%', 'every quote'],
      ['Document errors caught before filing', 'not measured', '19', 'new'],
      ['Supplier invoices checked line by line', 'spot checks', '100%', 'all of them'],
    ]);
  });

  it('without a baseline everything is new; a slower reply is said plainly', () => {
    const rows = beforeAfter(
      {
        medianFirstReplySeconds: 900,
        answeredSameDayPercent: 80,
        followedUpPercent: 60,
        documentErrorsCaught: 3,
        invoicesCheckedPercent: null,
      },
      { medianFirstReplySeconds: 600, answeredSameDayPercent: 90 },
    );
    expect(rows.map((r) => r.change)).toEqual(['slower', '-10 points', 'new', 'new']);
    expect(rows[0]!.better).toBe(false);
  });
});

describe('report periods (09 §1.4: ISO weeks)', () => {
  it('labels the week and the month as the Reports page does', () => {
    expect(periodLabel('week', '2026-10-19')).toBe('Week 43 · 19 to 25 October');
    expect(periodLabel('week', '2026-10-26')).toBe('Week 44 · 26 October to 1 November');
    expect(periodLabel('month', '2026-10-01')).toBe('October 2026');
  });
  it('the period after: next Monday, or the 1st of the next month', () => {
    expect(periodEnd('week', '2026-10-19')).toBe('2026-10-26');
    expect(periodEnd('month', '2026-10-01')).toBe('2026-11-01');
    expect(periodEnd('month', '2026-12-01')).toBe('2027-01-01');
  });
  it('last month from any day of this one, across the year', () => {
    expect(lastMonthStart('2026-11-01')).toBe('2026-10-01');
    // The catch-up days (2nd to 7th) are still about last month, never the one in progress.
    expect(lastMonthStart('2026-11-02')).toBe('2026-10-01');
    expect(lastMonthStart('2026-11-07')).toBe('2026-10-01');
    expect(lastMonthStart('2027-01-03')).toBe('2026-12-01');
    expect(lastMonthStart('2026-03-31')).toBe('2026-02-01');
  });
});

describe('report periods and their figures (02 §2.12)', () => {
  it('parses week and month slugs and refuses anything else', () => {
    expect(parsePeriod('2026-W43')).toEqual({ kind: 'week', start: '2026-10-19' });
    expect(parsePeriod('2026-W01')).toEqual({ kind: 'week', start: '2025-12-29' });
    expect(parsePeriod('2026-10')).toEqual({ kind: 'month', start: '2026-10-01' });
    expect(periodSlug('week', '2025-12-29')).toBe('2026-W01');
    expect(periodSlug('month', '2026-10-01')).toBe('2026-10');
    for (const bad of ['2026-W00', '2026-W54', '2026-00', '2026-13', 'week 43'])
      expect(parsePeriod(bad)).toBeNull();
  });

  it('the period and the one before it, in the tenant time zone', () => {
    const w = reportPeriods('week', '2026-10-19', 'Asia/Dubai');
    expect(w.end).toBe('2026-10-26');
    expect(w.period.start.toISOString()).toBe('2026-10-18T20:00:00.000Z');
    expect(w.previous.start.toISOString()).toBe('2026-10-11T20:00:00.000Z');
    const jan = reportPeriods('month', '2026-01-01', 'Asia/Dubai');
    expect(jan.end).toBe('2026-02-01');
    expect(jan.previous.start.toISOString()).toBe('2025-11-30T20:00:00.000Z');
  });

  it('stores the figures with the label and the table', () => {
    const figures = {
      tasks: 10,
      measures: {
        medianFirstReplySeconds: 840,
        answeredSameDayPercent: 97,
        followedUpPercent: null,
        documentErrorsCaught: 2,
        invoicesCheckedPercent: null,
      },
    };
    const m = reportMetrics(figures, DEFAULT_RULES.baseline, 'week', '2026-10-19');
    expect(m.label).toBe('Week 43 · 19 to 25 October');
    expect(m.tasks).toBe(10);
    expect(m.baselineFrom).toBeNull();
    expect(m.table.map((r) => r.key)).toContain('medianFirstReply');
  });
});
