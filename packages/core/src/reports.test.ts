import { describe, expect, it } from 'vitest';
import { beforeAfter, durationText, hoursFreed } from './reports';
import { DEFAULT_RULES } from './rules';

describe('report numbers (02 §2.12)', () => {
  it('hours freed from the minutes-per-task table', () => {
    const byAction = new Map([
      ['message.processed', 1_840],
      ['document.extracted', 600],
      ['quote.drafted', 94],
      ['unknown.action', 50],
    ]);
    // 1,840 × 1 + 600 × 3 + 94 × 12 = 4,768 minutes ≈ 79 h.
    expect(hoursFreed(byAction, DEFAULT_RULES.timeSaved.minutesPerTask)).toBe(79);
    expect(hoursFreed(new Map(), DEFAULT_RULES.timeSaved.minutesPerTask)).toBe(0);
  });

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
