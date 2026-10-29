import { describe, expect, it } from 'vitest';
import { fixedClock } from '../clock';
import {
  alertDue,
  freeTimeChip,
  freeTimeEnds,
  freeTimeClocks,
  freeTimeLine,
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
