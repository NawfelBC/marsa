import { describe, expect, it } from 'vitest';
import {
  businessDaysBetween,
  checkinAllowed,
  dormantCustomer,
  followupDue,
  lostVolume,
  outcomeAction,
  quoteExpired,
  topCustomers,
  usuallyShipsText,
  type FollowupQuote,
} from './sales';

const clock = {
  timeZone: 'Asia/Dubai',
  workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'] as const,
  publicHolidays: ['2026-12-02'],
};
const settings = { followUpAfterBusinessDays: 2, secondFollowUpAfterBusinessDays: 3, maxFollowUps: 2 };
// Tuesday 27 October 2026, 09:00 Dubai.
const now = new Date('2026-10-27T05:00:00Z');
const at = (iso: string) => new Date(iso);

describe('business days', () => {
  it.each([
    ['Saturday to Tuesday counts Monday and Tuesday', '2026-10-24T06:10:00Z', '2026-10-27T05:00:00Z', 2],
    ['Friday to Monday is one', '2026-10-23T06:00:00Z', '2026-10-26T05:00:00Z', 1],
    ['the same day is none', '2026-10-27T03:00:00Z', '2026-10-27T05:00:00Z', 0],
    ['a public holiday does not count', '2026-12-01T06:00:00Z', '2026-12-03T06:00:00Z', 1],
    [
      'local days, not UTC: 23:30 Monday Dubai to Tuesday is one',
      '2026-10-26T19:30:00Z',
      '2026-10-27T05:00:00Z',
      1,
    ],
    ['backwards is none', '2026-10-28T05:00:00Z', '2026-10-27T05:00:00Z', 0],
  ])('%s', (_name, from, to, days) => {
    expect(businessDaysBetween(at(from), at(to), { ...clock, workingDays: [...clock.workingDays] })).toBe(
      days,
    );
  });
});

describe('follow-up candidates (02 §3.8 steps 1 and 4)', () => {
  const base: FollowupQuote = {
    status: 'sent',
    sentAt: at('2026-10-23T06:00:00Z'), // Friday
    validUntil: '2026-10-30',
    followupCount: 0,
    lastFollowupAt: null,
    lastInboundAt: null,
    superseded: false,
    snoozedUntil: null,
    openFollowup: false,
  };
  const due = (over: Partial<FollowupQuote>, when = now) =>
    followupDue({ ...base, ...over }, when, settings, { ...clock, workingDays: [...clock.workingDays] });

  it.each<[string, Partial<FollowupQuote>, Date, { due: boolean; reason: string }]>([
    ['two business days after sending: due', {}, now, { due: true, reason: 'first' }],
    ['one business day: not yet', {}, at('2026-10-26T05:00:00Z'), { due: false, reason: 'too_soon' }],
    [
      'the customer answered in the thread',
      { lastInboundAt: at('2026-10-26T08:00:00Z') },
      now,
      { due: false, reason: 'answered' },
    ],
    [
      'a reply before the quote went out does not count',
      { lastInboundAt: at('2026-10-22T08:00:00Z') },
      now,
      { due: true, reason: 'first' },
    ],
    [
      'second follow-up three business days after the first',
      { followupCount: 1, lastFollowupAt: at('2026-10-22T06:00:00Z'), sentAt: at('2026-10-19T06:00:00Z') },
      now,
      { due: true, reason: 'second' },
    ],
    [
      'second follow-up too soon',
      { followupCount: 1, lastFollowupAt: at('2026-10-26T06:00:00Z') },
      now,
      { due: false, reason: 'too_soon' },
    ],
    [
      'the maximum is reached',
      { followupCount: 2, lastFollowupAt: at('2026-10-01T06:00:00Z') },
      now,
      { due: false, reason: 'max_reached' },
    ],
    ['no longer valid', { validUntil: '2026-10-26' }, now, { due: false, reason: 'expired' }],
    ['valid until today still counts', { validUntil: '2026-10-27' }, now, { due: true, reason: 'first' }],
    ['a revised quote replaced it', { superseded: true }, now, { due: false, reason: 'superseded' }],
    [
      'the customer asked us to wait',
      { snoozedUntil: at('2026-10-29T05:00:00Z') },
      now,
      { due: false, reason: 'snoozed' },
    ],
    ['a follow-up is already waiting', { openFollowup: true }, now, { due: false, reason: 'pending' }],
    ['not sent', { status: 'won' }, now, { due: false, reason: 'not_open' }],
  ])('%s', (_name, over, when, expected) => {
    expect(due(over, when)).toEqual(expected);
  });

  it('expires the day after its validity, in the tenant time zone', () => {
    expect(quoteExpired({ status: 'sent', validUntil: '2026-10-26' }, now, 'Asia/Dubai')).toBe(true);
    expect(quoteExpired({ status: 'sent', validUntil: '2026-10-27' }, now, 'Asia/Dubai')).toBe(false);
    expect(quoteExpired({ status: 'won', validUntil: '2026-10-01' }, now, 'Asia/Dubai')).toBe(false);
    expect(quoteExpired({ status: 'sent', validUntil: null }, now, 'Asia/Dubai')).toBe(false);
  });
});

describe('reading the customer’s answer (02 §3.8 replies)', () => {
  const labels = ['Option A · direct, 1 day', 'Option B · via Doha, 2 days'];
  const c = (over: Partial<Parameters<typeof outcomeAction>[0]>) => ({
    outcome: 'won' as const,
    chosenOptionLabel: 'Option B · via Doha, 2 days',
    lostReason: null,
    confidence: 0.92,
    ...over,
  });
  it.each<[string, Partial<Parameters<typeof outcomeAction>[0]>, ReturnType<typeof outcomeAction>]>([
    ['a sure "yes, option B": won with B', {}, { kind: 'won', optionIndex: 1, apply: true }],
    [
      'won but unsure: suggested to a person',
      { confidence: 0.7 },
      { kind: 'won', optionIndex: 1, apply: false },
    ],
    [
      'won without a known option: suggested',
      { chosenOptionLabel: 'Option C' },
      { kind: 'won', optionIndex: null, apply: false },
    ],
    [
      'lost on price',
      { outcome: 'lost', chosenOptionLabel: null, lostReason: 'price' },
      { kind: 'lost', reason: 'price', apply: true },
    ],
    [
      'lost without a reason: other',
      { outcome: 'lost', chosenOptionLabel: null },
      { kind: 'lost', reason: 'other', apply: true },
    ],
    ['asks for a better price', { outcome: 'needs_revision', chosenOptionLabel: null }, { kind: 'revision' }],
    ['still deciding', { outcome: 'still_open', chosenOptionLabel: null }, { kind: 'open' }],
    ['unclear', { outcome: 'unclear', chosenOptionLabel: null }, { kind: 'question' }],
  ])('%s', (_name, over, expected) => {
    expect(outcomeAction(c(over), labels)).toEqual(expected);
  });
});

describe('customers gone quiet (02 §3.8)', () => {
  const s = { minShipmentsPerMonth: 2, gapMultiplier: 2, minGapDays: 30 };
  const every = (days: number, count: number, lastDaysAgo: number) =>
    Array.from({ length: count }, (_, i) => new Date(now.getTime() - (lastDaysAgo + i * days) * 86_400_000));

  it('Al Fajr: about 6 a month, last 58 days ago: quiet', () => {
    const r = dormantCustomer(every(5, 36, 58), now, s);
    expect(r).toMatchObject({ quiet: true, daysSinceLast: 58, usualIntervalDays: 5 });
    expect(r.perMonth).toBeCloseTo(6, 0);
  });

  it('a regular customer who shipped last week is not quiet', () => {
    expect(dormantCustomer(every(10, 18, 7), now, s).quiet).toBe(false);
  });

  it('the gap must pass both the minimum and twice the usual interval', () => {
    // Every 20 days, last 35 days ago: over 30, but under 2 × 20 = 40.
    expect(dormantCustomer(every(20, 9, 35), now, { ...s, minShipmentsPerMonth: 1 }).quiet).toBe(false);
    expect(dormantCustomer(every(20, 9, 41), now, { ...s, minShipmentsPerMonth: 1 }).quiet).toBe(true);
  });

  it('occasional customers are not "regular", and no history is nothing', () => {
    expect(dormantCustomer(every(60, 3, 100), now, s)).toMatchObject({ quiet: false, regular: false });
    expect(dormantCustomer([], now, s)).toMatchObject({ quiet: false, regular: false, daysSinceLast: null });
  });

  it.each([
    [6, false, 'high'],
    [4, false, 'high'],
    [3, false, 'medium'],
    [2, false, 'medium'],
    [1.5, true, 'high'],
    [1.5, false, 'low'],
  ] as const)('%s a month (top 20%%: %s) is %s lost volume', (perMonth, top, band) => {
    expect(lostVolume(perMonth, top)).toBe(band);
  });

  it('usually ships, in the customer’s own unit', () => {
    expect(usuallyShipsText(6.2, 'container')).toBe('6 containers / month');
    expect(usuallyShipsText(4, 'air shipment')).toBe('4 air shipments / month');
    expect(usuallyShipsText(1, 'container')).toBe('1 container / month');
  });

  it('one check-in per 30 days; a "seasonal" dismissal waits 60', () => {
    expect(checkinAllowed(null, null, now)).toBe(true);
    expect(checkinAllowed(new Date(now.getTime() - 29 * 86_400_000), null, now)).toBe(false);
    expect(checkinAllowed(new Date(now.getTime() - 31 * 86_400_000), null, now)).toBe(true);
    expect(checkinAllowed(null, new Date(now.getTime() + 86_400_000), now)).toBe(false);
  });
});

describe('top customers (02 §3.8)', () => {
  it('ranks by invoiced revenue when there is any', () => {
    const revenue = new Map([
      ['a', 900],
      ['b', 50],
      ['c', 400],
      ['d', 10],
      ['e', 0],
      ['f', 300],
    ]);
    // 5 with revenue: the top one.
    expect([...topCustomers(revenue, [{ id: 'b', perMonth: 9 }])]).toEqual(['a']);
  });

  it('falls back to shipments a month among regular customers', () => {
    expect([
      ...topCustomers(new Map(), [
        { id: 'x', perMonth: 2 },
        { id: 'y', perMonth: 5 },
        { id: 'z', perMonth: 3 },
      ]),
    ]).toEqual(['y']);
    expect(topCustomers(new Map(), []).size).toBe(0);
  });
});
