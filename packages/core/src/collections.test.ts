import { describe, expect, it } from 'vitest';
import {
  excludedFromReminders,
  overdueInvoices,
  reminderPlan,
  statementTotals,
  stepFor,
  stillOwed,
  type ArInvoice,
} from './collections';

// The Credit Controller's cadence (02 §3.11), with date tables: Tuesday 27 Oct 2026 in Dubai.

const now = new Date('2026-10-27T06:00:00Z');
const inv = (id: string, dueDate: string, over: Partial<ArInvoice> = {}): ArInvoice => ({
  id,
  number: `KCS-INV-${id}`,
  dueDate,
  currency: 'AED',
  totalMinor: 500_000,
  balanceMinor: 500_000,
  status: 'open',
  ...over,
});
const plan = (over: Partial<Parameters<typeof reminderPlan>[0]>) =>
  reminderPlan({
    invoices: [],
    now,
    timeZone: 'Asia/Dubai',
    cadence: [3, 10, 20],
    workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    publicHolidays: [],
    excluded: false,
    promisedUntil: null,
    last: null,
    escalatedAt: null,
    ...over,
  });

describe('overdue', () => {
  it('is due before today with a balance, never disputed, paid or written off', () => {
    const list = overdueInvoices(
      [
        inv('1', '2026-10-20'),
        inv('2', '2026-10-27'),
        inv('3', '2026-10-01', { status: 'disputed' }),
        inv('4', '2026-10-01', { balanceMinor: 0, status: 'paid' }),
        inv('5', '2026-10-10', { status: 'partially_paid', balanceMinor: 120_000 }),
      ],
      '2026-10-27',
    );
    expect(list.map((i) => [i.id, i.daysOverdue])).toEqual([
      ['5', 17],
      ['1', 7],
    ]);
  });
});

describe('steps', () => {
  it.each<[number, number[], string | null]>([
    [2, [3, 10, 20], null],
    [3, [3, 10, 20], 'friendly'],
    [12, [3, 10, 20], 'firm'],
    [20, [3, 10, 20], 'final'],
    [5, [5, 15], 'friendly'],
    [15, [5, 15], 'final'],
    [7, [7], 'final'],
  ])('%i days overdue on %j → %s', (days, cadence, step) => {
    expect(stepFor(days, cadence)).toBe(step);
  });
});

describe('reminder plan (02 §3.11 step 2)', () => {
  it('the highest step among the overdue invoices', () => {
    expect(plan({ invoices: [inv('1', '2026-10-22'), inv('2', '2026-10-15')] })).toMatchObject({
      action: 'remind',
      step: 'firm',
    });
  });

  it('each step once, and at most one reminder per 5 working days', () => {
    const invoices = [inv('1', '2026-10-15')];
    expect(plan({ invoices, last: { step: 'firm', at: new Date('2026-10-26T06:00:00Z') } })).toEqual({
      action: 'none',
      reason: 'not_yet',
    });
    expect(
      plan({
        invoices: [inv('1', '2026-10-05')],
        last: { step: 'firm', at: new Date('2026-10-22T06:00:00Z') },
      }),
    ).toEqual({ action: 'none', reason: 'too_soon' });
    expect(
      plan({
        invoices: [inv('1', '2026-10-05')],
        last: { step: 'firm', at: new Date('2026-10-19T06:00:00Z') },
      }),
    ).toMatchObject({ action: 'remind', step: 'final' });
  });

  it('after the final reminder a person takes over, once', () => {
    const invoices = [inv('1', '2026-09-20')];
    expect(plan({ invoices, last: { step: 'final', at: new Date('2026-10-19T06:00:00Z') } })).toMatchObject({
      action: 'escalate',
    });
    expect(
      plan({
        invoices,
        last: { step: 'final', at: new Date('2026-10-19T06:00:00Z') },
        escalatedAt: new Date(),
      }),
    ).toEqual({ action: 'none', reason: 'escalated' });
  });

  it('disputed, excluded and promised customers get nothing', () => {
    expect(plan({ invoices: [inv('1', '2026-10-01', { status: 'disputed' })] })).toEqual({
      action: 'none',
      reason: 'nothing_overdue',
    });
    expect(plan({ invoices: [inv('1', '2026-10-01')], excluded: true })).toEqual({
      action: 'none',
      reason: 'excluded',
    });
    expect(plan({ invoices: [inv('1', '2026-10-01')], promisedUntil: '2026-11-05' })).toEqual({
      action: 'none',
      reason: 'promised',
    });
    // A promise that passed: reminders resume.
    expect(plan({ invoices: [inv('1', '2026-10-01')], promisedUntil: '2026-10-20' }).action).toBe('remind');
  });

  it('holidays do not count as working days between reminders', () => {
    const invoices = [inv('1', '2026-10-05')];
    const last = { step: 'firm' as const, at: new Date('2026-10-19T06:00:00Z') };
    expect(plan({ invoices, last, publicHolidays: ['2026-10-21', '2026-10-22'] })).toEqual({
      action: 'none',
      reason: 'too_soon',
    });
  });
});

describe('the executor re-check (D10)', () => {
  it('a reminder is still owed only while one of its invoices has a balance', () => {
    expect(stillOwed(['1'], [inv('1', '2026-10-01', { balanceMinor: 0, status: 'paid' })])).toBe(false);
    expect(
      stillOwed(
        ['1', '2'],
        [inv('1', '2026-10-01', { balanceMinor: 0, status: 'paid' }), inv('2', '2026-10-01')],
      ),
    ).toBe(true);
  });
});

describe('statement totals', () => {
  it('per currency', () => {
    const list = overdueInvoices(
      [
        inv('1', '2026-10-01'),
        inv('2', '2026-10-02', { currency: 'USD', balanceMinor: 10_000 }),
        inv('3', '2026-10-03'),
      ],
      '2026-10-27',
    );
    expect(statementTotals(list)).toEqual([
      { currency: 'AED', balanceMinor: 1_000_000 },
      { currency: 'USD', balanceMinor: 10_000 },
    ]);
  });

  it('a step past the cadence still reads as the last one, and an unknown cadence uses all three', () => {
    expect(stepFor(40, [3, 10, 20])).toBe('final');
    expect(stepFor(5, [1, 2, 3, 4])).toBe('final');
  });

  it('no reminder before the first step', () => {
    expect(plan({ invoices: [inv('1', '2026-10-26')] })).toEqual({ action: 'none', reason: 'not_yet' });
  });

  it('the final reminder too recent: wait before escalating', () => {
    expect(
      plan({
        invoices: [inv('1', '2026-09-20')],
        last: { step: 'final', at: new Date('2026-10-26T06:00:00Z') },
      }),
    ).toEqual({ action: 'none', reason: 'too_soon' });
  });
});

describe('customers kept out of automatic reminders (listed in the report)', () => {
  const inv = (
    id: string,
    dueDate: string,
    balanceMinor: number,
    currency = 'AED',
    status: 'open' | 'disputed' = 'open',
  ) => ({
    id,
    number: id,
    dueDate,
    currency,
    totalMinor: balanceMinor,
    balanceMinor,
    status,
  });
  it('lists only flagged customers with something overdue, per currency, largest first', () => {
    const today = '2026-10-27';
    expect(
      excludedFromReminders(
        [
          {
            name: 'Golden Sands',
            noAutoReminders: true,
            invoices: [
              inv('a', '2026-10-01', 300_000),
              inv('b', '2026-10-10', 200_000),
              inv('c', '2026-10-05', 50_000, 'USD'),
            ],
          },
          {
            name: 'Key but paid up',
            noAutoReminders: true,
            invoices: [inv('d', '2026-11-30', 100_000), inv('e', '2026-10-01', 90_000, 'AED', 'disputed')],
          },
          { name: 'Reminded', noAutoReminders: false, invoices: [inv('f', '2026-10-01', 999_000)] },
          { name: 'Small', noAutoReminders: true, invoices: [inv('g', '2026-10-20', 10_000)] },
        ],
        today,
      ),
    ).toEqual([
      {
        name: 'Golden Sands',
        invoices: 3,
        overdue: [
          { currency: 'AED', minor: 500_000 },
          { currency: 'USD', minor: 50_000 },
        ],
      },
      { name: 'Small', invoices: 1, overdue: [{ currency: 'AED', minor: 10_000 }] },
    ]);
  });
});
