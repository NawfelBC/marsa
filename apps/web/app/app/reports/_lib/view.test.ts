import { describe, expect, it } from 'vitest';
import {
  earlierReports,
  minutesTable,
  parsePeriod,
  periodSlug,
  rangeText,
  reportView,
  sentenceCase,
} from './view';

describe('reports view (02 §2.12)', () => {
  it('reads periods from the URL (ISO weeks, months)', () => {
    expect(parsePeriod('2026-W43')).toEqual({ kind: 'week', start: '2026-10-19' });
    expect(parsePeriod('2026-W01')).toEqual({ kind: 'week', start: '2025-12-29' });
    expect(parsePeriod('2026-10')).toEqual({ kind: 'month', start: '2026-10-01' });
    expect(parsePeriod('2026-W60')).toBeNull();
    expect(parsePeriod('2026-13')).toBeNull();
    expect(parsePeriod('x')).toBeNull();
    expect(periodSlug('week', '2026-10-19')).toBe('2026-W43');
    expect(periodSlug('month', '2026-10-01')).toBe('2026-10');
    // The ISO year at the year boundary: the URL opens the same week again.
    expect(periodSlug('week', '2025-12-29')).toBe('2026-W01');
    expect(parsePeriod(periodSlug('week', '2025-12-29'))).toEqual({ kind: 'week', start: '2025-12-29' });
    expect(rangeText('2026-09-08', '2026-09-19')).toBe('8 to 19 September');
    expect(rangeText('2026-09-28', '2026-10-02')).toBe('28 September to 2 October');
  });

  it('builds the week 43 page', () => {
    const v = reportView(
      {
        periodKind: 'week',
        periodStart: '2026-10-19',
        periodEnd: '2026-10-25',
        metrics: {
          label: 'Week 43 · 19 to 25 October',
          tasks: 3412,
          hoursFreed: 186,
          errorsCaughtMinor: 691_000,
          perDay: [
            { date: '2026-10-19', tasks: 612 },
            { date: '2026-10-22', tasks: 640 },
          ],
          byCrew: [
            { roleKey: 'operations_coordinator', tasks: 1840 },
            { roleKey: 'documentation_officer', tasks: 864 },
            { roleKey: 'accounts_payable_officer', tasks: 212 },
            { roleKey: 'customer_service_officer', tasks: 196 },
            { roleKey: 'pricing_officer', tasks: 94 },
            { roleKey: 'shipment_controller', tasks: 90 },
            { roleKey: 'chief_of_staff', tasks: 70 },
            { roleKey: 'sales_coordinator', tasks: 46 },
          ],
          baselineFrom: '2026-09-08',
          baselineTo: '2026-09-19',
        },
        narrative: null,
      },
      'AED',
    );
    expect([v.label, v.tasks, v.hours, v.caught]).toEqual([
      'Week 43 · 19 to 25 October',
      '3,412',
      '~186 h',
      'AED 6,910',
    ]);
    expect(v.bars.map((b) => b.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(v.bars[3]).toMatchObject({ value: '640', top: true, percent: 100 });
    expect(v.bars[1]).toMatchObject({ value: '0', percent: 0 });
    expect(v.crew.map((c) => [c.name, c.value])).toEqual([
      ['Operations Coordinator', '1,840'],
      ['Documentation Officer', '864'],
      ['Accounts Payable Officer', '212'],
      ['Customer Service Officer', '196'],
      ['Pricing Officer', '94'],
      ['Others (3)', '206'],
    ]);
    expect(v.crew.map((c) => c.muted)).toEqual([false, false, false, false, false, true]);
    expect(v.baselineText).toBe('8 to 19 September');
  });
});

describe('earlierReports', () => {
  // Composed at 06:00 Dubai on the report day, as the job and the seed do.
  const at = (iso: string) => new Date(`${iso}T02:00:00Z`);
  const reports = [
    { periodKind: 'week' as const, periodStart: '2026-10-19', periodEnd: '2026-10-25', createdAt: at('2026-10-26') },
    { periodKind: 'week' as const, periodStart: '2026-10-12', periodEnd: '2026-10-18', createdAt: at('2026-10-19') },
    { periodKind: 'week' as const, periodStart: '2026-09-28', periodEnd: '2026-10-04', createdAt: at('2026-10-05') },
    { periodKind: 'month' as const, periodStart: '2026-09-01', periodEnd: '2026-09-30', createdAt: at('2026-10-01') },
    { periodKind: 'month' as const, periodStart: '2025-12-01', periodEnd: '2025-12-31', createdAt: at('2026-01-01') },
  ];

  it('mixes weekly and monthly, newest period first, without the one on screen', () => {
    const list = earlierReports(reports, { periodKind: 'week', periodStart: '2026-10-19' }, 'Asia/Dubai');
    expect(list.map((r) => [r.title, r.meta])).toEqual([
      ['Week 42 · 12 to 18 October', 'Weekly · written Monday 06:00'],
      ['Week 40 · 28 September to 4 October', 'Weekly · written Monday 06:00'],
      ['September', 'Monthly · written 1 October'],
      ['December 2025', 'Monthly · written 1 January'],
    ]);
    expect(list.map((r) => r.href)).toEqual([
      '/app/reports/2026-W42',
      '/app/reports/2026-W40',
      '/app/reports/2026-09',
      '/app/reports/2025-12',
    ]);
    expect(list.map((r) => [r.short, r.shortMeta])).toEqual([
      ['Week 42', '12 to 18 Oct'],
      ['Week 40', '28 Sep to 4 Oct'],
      ['September', 'Monthly'],
      ['December 2025', 'Monthly'],
    ]);
  });

  it('keeps the week when a month is on screen, and stops at the limit', () => {
    const list = earlierReports(reports, { periodKind: 'month', periodStart: '2026-09-01' }, 'Asia/Dubai', 2);
    expect(list.map((r) => r.short)).toEqual(['Week 43', 'Week 42']);
    expect(earlierReports([], { periodKind: 'week', periodStart: '2026-10-19' }, 'Asia/Dubai')).toEqual([]);
  });

  it('starts the table words with a capital', () => {
    expect(['not measured', 'spot checks', '14× faster', '+36 points'].map(sentenceCase)).toEqual([
      'Not measured',
      'Spot checks',
      '14× faster',
      '+36 points',
    ]);
  });
});

describe('minutesTable', () => {
  it('lists the task types that save time, in the settings order', () => {
    expect(minutesTable({ 'quote.drafted': 12, 'message.processed': 1, 'brief.sent': 0 })).toEqual([
      'Email linked to its shipment: 1 min',
      'Quote drafted: 12 min',
    ]);
  });
});
