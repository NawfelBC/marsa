import { describe, expect, it } from 'vitest';
import { parsePeriod, periodSlug, rangeText, reportView, minutesTable } from './view';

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
    expect(v.baselineText).toBe('8 to 19 September');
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
