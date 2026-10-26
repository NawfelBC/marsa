import { describe, expect, it } from 'vitest';
import {
  addBusinessHours,
  compareReplies,
  procurementState,
  selectPartners,
  servicesFor,
  type PartnerCandidate,
  type PartnerReply,
} from './procurement';

const clock = {
  timeZone: 'Asia/Dubai',
  workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'] as Array<'mon' | 'tue' | 'wed' | 'thu' | 'fri'>,
  publicHolidays: ['2026-12-02'],
  workdayStart: '07:00',
  workdayEnd: '19:00',
};

describe('the reply deadline in business hours (02 §3.7 step 3)', () => {
  it.each([
    ['inside the day', '2026-10-27T04:55:00Z', 4, '2026-10-27T08:55:00.000Z'],
    ['past the close: the rest tomorrow', '2026-10-27T13:00:00Z', 4, '2026-10-28T05:00:00.000Z'],
    ['sent at night: from the next opening', '2026-10-27T18:00:00Z', 4, '2026-10-28T07:00:00.000Z'],
    ['Friday afternoon: Monday', '2026-10-30T13:00:00Z', 4, '2026-11-02T05:00:00.000Z'],
    ['over a public holiday', '2026-12-01T13:00:00Z', 4, '2026-12-03T05:00:00.000Z'],
  ])('%s', (_l, from, hours, expected) => {
    expect(addBusinessHours(new Date(from), hours, clock).toISOString()).toBe(expected);
  });
});

const p = (id: string, over: Partial<PartnerCandidate> = {}): PartnerCandidate => ({
  id,
  name: id,
  country: 'KE',
  tags: ['east_africa'],
  responseRate: null,
  medianReplyHours: null,
  winShare: null,
  preferred: false,
  ...over,
});

describe('partner selection (02 §3.7 step 1)', () => {
  it('those covering the country or region, preferred and responsive first, at most the count', () => {
    const r = selectPartners(
      [
        p('slow', { responseRate: 0.2, medianReplyHours: 30 }),
        p('fast', { responseRate: 0.95, medianReplyHours: 1.5 }),
        p('fav', { preferred: true }),
        p('tz', { country: 'TZ' }),
        p('eu', { country: 'DE', tags: ['europe'] }),
      ],
      'KE',
      3,
    );
    expect(r.partners.map((x) => x.id)).toEqual(['fav', 'fast', 'tz']);
    expect(r.handToPerson).toBeNull();
  });

  it('fewer than two partners: a person sets them up', () => {
    expect(selectPartners([p('only')], 'KE', 4).handToPerson).toBe('Fewer than two partners set up for KE');
    expect(selectPartners([p('a'), p('b')], 'AR', 4).partners).toEqual([]);
  });
});

const reply = (partnerId: string, over: Partial<PartnerReply> = {}): PartnerReply => ({
  partnerId,
  partnerName: partnerId,
  totalMinor: null,
  currency: null,
  lines: [],
  transitDays: null,
  validUntil: null,
  receivedAt: new Date('2026-10-27T06:00:00Z'),
  ...over,
});
const ctx = {
  fx: { base: 'AED', rates: { USD: 3.6725 } },
  currency: 'AED',
  chargeableKg: 140,
  volumeCbm: 2,
  containers: 1,
  readyDate: '2026-11-02',
};

describe('comparing replies (02 §3.7 step 6)', () => {
  it('converts, works out per-unit lines, keeps the latest per partner, best first', () => {
    const r = compareReplies(
      [
        reply('savanna', { totalMinor: 284_000, currency: 'USD', transitDays: 3 }),
        reply('rift', {
          lines: [
            { description: 'Clearance', amountMinor: 45_000, currency: 'USD', basis: 'per_shipment' },
            { description: 'Trucking', amountMinor: 210_000, currency: 'USD', basis: 'per_container' },
          ],
          transitDays: 4,
        }),
        reply('steppe', {
          lines: [{ description: 'Delivery', amountMinor: 85, currency: 'USD', basis: 'per_kg' }],
        }),
        reply('savanna', {
          totalMinor: 276_000,
          currency: 'USD',
          transitDays: 3,
          receivedAt: new Date('2026-10-27T07:00:00Z'),
        }),
      ],
      ctx,
    );
    expect(r.ranked.map((x) => [x.partnerId, x.comparableMinor, x.computed])).toEqual([
      ['steppe', 43_703, true],
      ['rift', 936_488, true],
      ['savanna', 1_013_610, false],
    ]);
  });

  it('a validity before the ready date is left out; an unknown currency is named', () => {
    const r = compareReplies(
      [
        reply('old', { totalMinor: 100, currency: 'USD', validUntil: '2026-10-30' }),
        reply('ksa', { totalMinor: 420_000, currency: 'SAR' }),
      ],
      ctx,
    );
    expect(r.ranked).toEqual([]);
    expect(r.missingRates).toEqual(['SAR']);
  });

  it('a per-cbm price without a known volume is not ranked as free', () => {
    const r = compareReplies(
      [
        reply('percbm', {
          lines: [{ description: 'LCL', amountMinor: 4_500, currency: 'USD', basis: 'per_cbm' }],
        }),
        reply('allin', { totalMinor: 300_000, currency: 'USD' }),
      ],
      { ...ctx, volumeCbm: 0 },
    );
    expect(r.ranked.map((x) => x.partnerId)).toEqual(['allin']);
  });

  it('ties go to the faster partner', () => {
    const r = compareReplies(
      [
        reply('slow', { totalMinor: 100_000, currency: 'AED', transitDays: 5 }),
        reply('quick', { totalMinor: 100_000, currency: 'AED', transitDays: 2 }),
      ],
      ctx,
    );
    expect(r.ranked.map((x) => x.partnerId)).toEqual(['quick', 'slow']);
  });
});

describe('when the quote goes ahead (02 §3.7 step 7)', () => {
  it.each([
    [3, false, false, 'proceed'],
    [2, false, false, 'wait'],
    [1, true, false, 'proceed'],
    [0, true, false, 'extend'],
    [0, true, true, 'hand_to_person'],
  ] as const)(
    '%i replies, deadline passed %s, extended %s → %s',
    (replied, deadlinePassed, extended, state) => {
      expect(procurementState({ replied, minResponses: 3, deadlinePassed, extended })).toBe(state);
    },
  );

  it('a Gulf country is covered by its own tag or the gcc region (final review #19)', () => {
    const r = selectPartners(
      [
        p('uae-trucks', { country: 'AE', tags: ['OM', 'trucking'] }),
        p('gulf', { country: 'AE', tags: ['gcc'] }),
        p('ksa-only', { country: 'SA', tags: ['ksa'] }),
      ],
      'OM',
      4,
    );
    expect(r.partners.map((x) => x.id).sort()).toEqual(['gulf', 'uae-trucks']);
  });

  it('a partner tagged with its services is asked only for those; untagged partners do everything', () => {
    const candidates = [
      p('customs-only', { tags: ['east_africa', 'customs'] }),
      p('door', { tags: ['east_africa', 'customs', 'door_delivery'] }),
      p('general'),
    ];
    expect(
      selectPartners(candidates, 'KE', 4, ['customs', 'door_delivery'])
        .partners.map((x) => x.id)
        .sort(),
    ).toEqual(['door', 'general']);
    expect(selectPartners(candidates, 'KE', 4, ['customs']).partners).toHaveLength(3);
  });
});

describe('servicesFor (02 §3.7 step 1: door delivery, customs, trucking)', () => {
  it.each([
    [{ serviceScope: 'port_to_door' }, 'sea_fcl', ['customs', 'door_delivery']],
    [{ serviceScope: 'door_to_door' }, 'air', ['customs', 'door_delivery']],
    [{ serviceScope: 'port_to_port' }, 'sea_fcl', []],
    [{}, 'road', ['trucking']],
  ] as const)('%j %s → %j', (cargo, mode, services) => expect(servicesFor(cargo, mode)).toEqual(services));
});
