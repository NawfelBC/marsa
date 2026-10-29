import { describe, expect, it } from 'vitest';
import { fixedClock } from '../clock';
import {
  alertDue,
  clocksFromFacts,
  freeTimeChip,
  freeTimeEnds,
  freeTimeClocks,
  freeTimeLine,
  freeTimePressure,
  mostPressing,
  perDayRateFromCharges,
  resolveFreeDays,
  type Clock,
} from './free-time';
import type { StoredMilestone } from './milestones';

const TZ = 'Asia/Dubai';
const m = (
  kind: StoredMilestone['kind'],
  at: string,
  container: string | null = 'MSCU6612083',
): StoredMilestone => ({
  kind,
  classifier: 'actual',
  at: new Date(at),
  dateOnly: false,
  source: 'carrier_email',
  locationCode: 'AEJEA',
  locationName: 'Jebel Ali',
  containerNumber: container,
  vessel: null,
  voyage: null,
  flight: null,
  evidence: { quote: 'x' },
  receivedAt: new Date(at),
});

describe('free days: arrival notice, then agreement, then tenant default; never assumed', () => {
  it.each([
    [
      { arrivalNotice: 5, agreement: 7, tenantDefault: 4 },
      { days: 5, source: 'arrival_notice' },
    ],
    [
      { arrivalNotice: null, agreement: 7, tenantDefault: 4 },
      { days: 7, source: 'agreement' },
    ],
    [
      { arrivalNotice: null, agreement: null, tenantDefault: 4 },
      { days: 4, source: 'tenant_default' },
    ],
    [
      { arrivalNotice: 0, agreement: 7, tenantDefault: 4 },
      { days: 0, source: 'arrival_notice' },
    ],
    [{ arrivalNotice: null, agreement: null, tenantDefault: null }, null],
    [{ arrivalNotice: -2, agreement: null, tenantDefault: null }, null],
    [{ arrivalNotice: 4.5, agreement: null, tenantDefault: null }, null],
  ])('%j → %j', (input, expected) => {
    expect(resolveFreeDays(input)).toEqual(expected);
  });
});

describe('demurrage and detention clocks (fake clock)', () => {
  const clock = fixedClock('2026-10-27T05:46:00Z'); // Tue 27 Oct, 09:46 Dubai
  const five = { days: 5, source: 'arrival_notice' as const };
  const rate = { amountMinor: 45_000, currency: 'AED', source: 'arrival_notice' as const };
  const clocks = (milestones: StoredMilestone[], over: Partial<Parameters<typeof freeTimeClocks>[0]> = {}) =>
    freeTimeClocks({
      containers: ['MSCU6612083'],
      milestones,
      demurrage: { freeDays: five, rate },
      detention: { freeDays: null, rate: null },
      now: clock.now(),
      timeZone: TZ,
      ...over,
    });

  it('nothing runs before the discharge', () => {
    expect(clocks([]).map((c) => c.status)).toEqual(['not_started', 'not_started']);
  });

  it('demurrage: last free day = discharge date + free days; counts down day by day', () => {
    const [dem] = clocks([m('discharged', '2026-10-24T03:00:00Z')]);
    expect(dem).toMatchObject({
      status: 'running',
      startedOn: '2026-10-24',
      lastFreeDay: '2026-10-29',
      daysLeft: 2,
      daysOver: 0,
      costMinor: 0,
    });
    clock.set('2026-10-29T06:00:00Z');
    expect(clocks([m('discharged', '2026-10-24T03:00:00Z')])[0]).toMatchObject({ daysLeft: 0, daysOver: 0 });
    clock.set('2026-11-01T06:00:00Z');
    expect(clocks([m('discharged', '2026-10-24T03:00:00Z')])[0]).toMatchObject({
      daysLeft: -3,
      daysOver: 3,
      costMinor: 135_000,
    });
    clock.set('2026-10-27T05:46:00Z');
  });

  it('a discharge late in the evening counts on its Dubai date', () => {
    expect(clocks([m('discharged', '2026-10-24T21:30:00Z')])[0]?.startedOn).toBe('2026-10-25');
  });

  it('gate-out stops demurrage and starts detention; unknown detention free days say so', () => {
    const [dem, det] = clocks([
      m('discharged', '2026-10-20T03:00:00Z'),
      m('gate_out', '2026-10-27T04:00:00Z'),
    ]);
    expect(dem).toMatchObject({
      status: 'stopped',
      endedOn: '2026-10-27',
      daysOver: 2,
      costMinor: 90_000,
      daysLeft: null,
    });
    expect(det).toMatchObject({
      status: 'unknown',
      startedOn: '2026-10-27',
      lastFreeDay: null,
      costMinor: null,
    });
  });

  it('no per-day rate in the data: days only, never an amount', () => {
    clock.set('2026-11-01T06:00:00Z');
    const [dem] = clocks([m('discharged', '2026-10-24T03:00:00Z')], {
      demurrage: { freeDays: five, rate: null },
    });
    expect(dem).toMatchObject({ daysOver: 3, costMinor: null });
    clock.set('2026-10-27T05:46:00Z');
  });

  it('a report without a container counts for every container', () => {
    const all = freeTimeClocks({
      containers: ['A', 'B'],
      milestones: [m('discharged', '2026-10-24T03:00:00Z', null), m('gate_out', '2026-10-26T03:00:00Z', 'A')],
      demurrage: { freeDays: five, rate: null },
      detention: { freeDays: five, rate: null },
      now: clock.now(),
      timeZone: TZ,
    });
    expect(all.map((c) => `${c.container}:${c.kind}:${c.status}`)).toEqual([
      'A:demurrage:stopped',
      'A:detention:running',
      'B:demurrage:running',
      'B:detention:not_started',
    ]);
  });
});

const running = (daysLeft: number): Clock => ({
  container: 'X',
  kind: 'demurrage',
  status: 'running',
  startedOn: '2026-10-24',
  lastFreeDay: '2026-10-29',
  endedOn: null,
  daysLeft,
  daysOver: Math.max(0, -daysLeft),
  freeDays: { days: 5, source: 'arrival_notice' },
  costMinor: null,
  rate: null,
});

describe('alerts at 3, 1 and 0 days left', () => {
  it.each([
    [4, [], null],
    [3, [], 3],
    [2, [3], null],
    [1, [3], 1],
    [0, [3, 1], 0],
    [0, [], 0],
    [-2, [3, 1, 0], null],
    [1, [0], null],
    [3, [-1], 3],
  ])('%i days left, sent %j → %j', (left, sent, due) => {
    expect(alertDue(running(left), [3, 1, 0], sent)).toBe(due);
  });

  it('a stopped or unknown clock never alerts', () => {
    expect(alertDue({ ...running(0), status: 'stopped' }, [3, 1, 0], [])).toBeNull();
    expect(alertDue({ ...running(0), status: 'unknown', daysLeft: null }, [3, 1, 0], [])).toBeNull();
  });
});

describe('chip, pressing clock and line', () => {
  it.each([
    [5, null],
    [2, { label: '2 days free', tone: 'warn' }],
    [1, { label: '1 day free', tone: 'warn' }],
    [0, { label: 'Last free day', tone: 'crit' }],
    [-1, { label: '1 day over', tone: 'crit' }],
    [-3, { label: '3 days over', tone: 'crit' }],
  ])('%i days left → %j', (left, chip) => {
    const got = freeTimeChip(mostPressing([running(left)], 3));
    expect(got).toEqual(chip ? { ...chip, container: running(left).container, daysLeft: left } : null);
  });

  it.each([
    [2, 'in 2 days'],
    [1, 'tomorrow'],
    [0, 'today'],
    [-1, '1 day over'],
    [-4, '4 days over'],
  ])('free time ends %i → %s', (left, words) => {
    expect(freeTimeEnds(left)).toBe(words);
  });

  it('free time unknown is shown, never hidden', () => {
    expect(freeTimeChip(mostPressing([{ ...running(0), status: 'unknown', daysLeft: null }], 3))).toEqual({
      label: 'Free time unknown',
      tone: 'muted',
      container: running(0).container,
      daysLeft: null,
    });
  });

  it('the key date line names the source and the rate only when known', () => {
    const day = (d: string) => (d === '2026-10-29' ? 'Thu 29 Oct' : d);
    expect(freeTimeLine(running(2), day)).toBe(
      'Demurrage: Last free day Thu 29 Oct · 2 days left · 5 free days from the arrival notice',
    );
    expect(
      freeTimeLine(
        { ...running(2), rate: { amountMinor: 45_000, currency: 'AED', source: 'agreement' } },
        day,
      ),
    ).toBe(
      'Demurrage: Last free day Thu 29 Oct · 2 days left · 5 free days from the arrival notice · AED 450 a day',
    );
  });
});

describe('per-day rate from the arrival notice charges', () => {
  it('reads a demurrage charge given per day, nothing else', () => {
    expect(
      perDayRateFromCharges(
        [
          { description: 'THC', amount: 950, currency: 'AED' },
          { description: 'Demurrage per day after free time', amount: 450, currency: 'AED' },
        ],
        'demurrage',
      ),
    ).toEqual({ amountMinor: 45_000, currency: 'AED', source: 'arrival_notice' });
    expect(
      perDayRateFromCharges([{ description: 'Demurrage', amount: 1800, currency: 'AED' }], 'demurrage'),
    ).toBeNull();
    expect(
      perDayRateFromCharges([{ description: 'Detention / day', amount: 300, currency: null }], 'detention'),
    ).toBeNull();
  });
});

describe('lines, chips and clocks for every state', () => {
  const day = (d: string) => d;

  it('the key-date line in each state, with its source and rate', () => {
    expect(freeTimeLine({ ...running(1), status: 'unknown', freeDays: null }, day)).toBe(
      'Demurrage: free time unknown',
    );
    expect(freeTimeLine({ ...running(1), kind: 'detention', freeDays: null, lastFreeDay: null }, day)).toBe(
      'Detention: not started',
    );
    expect(freeTimeLine(running(1), day)).toContain('1 day left');
    expect(freeTimeLine(running(0), day)).toContain('· today ·');
    expect(freeTimeLine(running(-1), day)).toContain('1 day over');
    expect(freeTimeLine(running(-3), day)).toContain('3 days over');
    expect(freeTimeLine({ ...running(-2), status: 'stopped', daysOver: 2 }, day)).toContain(
      'ended 2 days over',
    );
    expect(freeTimeLine({ ...running(1), status: 'stopped', daysOver: 0 }, day)).toContain('ended in time');
    expect(
      freeTimeLine(
        {
          ...running(2),
          freeDays: { days: 7, source: 'agreement' },
          rate: { amountMinor: 45_000, currency: 'AED', source: 'agreement' },
        },
        day,
      ),
    ).toBe(
      'Demurrage: Last free day 2026-10-29 · 2 days left · 7 free days from your agreement · AED 450 a day',
    );
  });

  it('a stopped or unknown clock has no chip but unknown; null stays null', () => {
    expect(freeTimeChip(null)).toBeNull();
    expect(freeTimeChip({ ...running(2), daysLeft: null })).toBeNull();
  });

  it('per-day rates: only a per-day line that names the clock, with a currency; 3-decimal currencies', () => {
    const line = (description: string, amount: number | null, currency: string | null) => ({
      description,
      amount,
      currency,
    });
    expect(perDayRateFromCharges([line('Detention per day', 20, 'KWD')], 'detention')).toEqual({
      amountMinor: 20_000,
      currency: 'KWD',
      source: 'arrival_notice',
    });
    expect(perDayRateFromCharges([line('Demurrage per day', 450, null)], 'demurrage')).toBeNull();
    expect(perDayRateFromCharges([line('Demurrage per day', 0, 'AED')], 'demurrage')).toBeNull();
    expect(perDayRateFromCharges([line('Demurrage per day', 450, 'dirham')], 'demurrage')).toBeNull();
    expect(perDayRateFromCharges([line('Demurrage', 450, 'AED')], 'demurrage')).toBeNull();
  });

  const tracking = {
    defaultFreeDays: null,
    defaultDetentionFreeDays: 10,
    freeTimeAlertDays: [3, 1, 0],
    agreements: [
      {
        organizationId: 'carrier',
        freeDays: 6,
        detentionFreeDays: 12,
        perDayRateMinor: 30_000,
        currency: 'AED',
      },
    ],
  };
  const now = new Date('2026-10-27T05:46:00Z');

  it("the carrier's agreement when the customer has none; its rate when the notice prints none", () => {
    const clocks = clocksFromFacts({
      containers: ['MSCU6612083', ''],
      customerId: 'customer',
      carrierId: 'carrier',
      milestones: [m('discharged', '2026-10-24T06:00:00Z')],
      destination: { code: 'AEJEA', name: 'Jebel Ali' },
      notice: null,
      tracking,
      now,
      timeZone: TZ,
    });
    expect(clocks).toHaveLength(2);
    const dem = clocks.find((c) => c.kind === 'demurrage')!;
    expect(dem.freeDays).toEqual({ days: 6, source: 'agreement' });
    expect(dem.rate).toMatchObject({ amountMinor: 30_000, source: 'agreement' });
    const det = clocks.find((c) => c.kind === 'detention')!;
    expect(det.status).toBe('not_started');
  });

  it('a discharge at another port starts nothing (B181)', () => {
    const elsewhere = {
      ...m('discharged', '2026-10-24T06:00:00Z'),
      locationCode: 'LKCMB',
      locationName: 'Colombo',
    };
    const clocks = clocksFromFacts({
      containers: ['MSCU6612083'],
      customerId: null,
      carrierId: null,
      milestones: [elsewhere],
      destination: { code: 'AEJEA', name: 'Jebel Ali' },
      notice: { freeTimeDays: 5, charges: [] },
      tracking: { ...tracking, agreements: [] },
      now,
      timeZone: TZ,
    });
    expect(clocks.every((c) => c.status === 'not_started')).toBe(true);
  });

  it('pressure only inside the alert window, and only for a running clock', () => {
    expect(freeTimePressure([running(2)], [3, 1, 0])).toEqual({ daysLeft: 2, container: 'X' });
    expect(freeTimePressure([running(5)], [3, 1, 0])).toBeNull();
    expect(freeTimePressure([], [])).toBeNull();
  });
});
