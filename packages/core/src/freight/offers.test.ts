import { describe, expect, it } from 'vitest';
import {
  compareOffers,
  eastCoastRouting,
  followUpStep,
  offerFlags,
  type CompareContext,
  type Offer,
  type OfferLine,
  type OfferToCompare,
} from './offers';

const notStated = { value: null, source: null };
const line = (over: Partial<OfferLine>): OfferLine => ({
  kind: 'freight',
  name: 'Ocean freight',
  amountMinor: 100_000,
  currency: 'USD',
  basis: 'per_container',
  source: null,
  ...over,
});
const offer = (over: Partial<Offer> = {}): Offer => ({
  lines: [
    line({}),
    line({ kind: 'origin_charge', name: 'THC Jebel Ali', amountMinor: 85_000, currency: 'AED' }),
  ],
  currency: 'USD',
  validUntil: { value: '2026-11-30', source: 'valid until 30 Nov' },
  transitDays: { value: 24, source: '24 days' },
  via: { value: null, source: null, code: null },
  truckingLeg: notStated,
  freeDays: { value: 14, source: '14 days free' },
  localChargesIncluded: false,
  conditions: [],
  exclusions: [],
  ...over,
});
const ctx: CompareContext = {
  fx: { base: 'AED', rates: { USD: 3.6725, EUR: 4 } },
  currency: 'AED',
  mode: 'sea_fcl',
  chargeableKg: 0,
  volumeCbm: 0,
  containers: 2,
  readyDate: '2026-11-10',
  quoteValidUntil: '2026-11-20',
};
const o = (id: string, of: Offer, at = 0): OfferToCompare => ({
  id,
  supplierName: id,
  offer: of,
  receivedAt: new Date(1_800_000_000_000 + at),
});
const codes = (of: Offer) => offerFlags(of, ctx).map((f) => f.code);

describe('offer flags (B252)', () => {
  it.each<[string, Partial<Offer>, string[]]>([
    ['a complete offer', {}, []],
    ['no local charges', { lines: [line({})] }, ['missing_local_charges']],
    ['local charges said to be included', { lines: [line({})], localChargesIncluded: true }, []],
    ['no validity', { validUntil: notStated }, ['missing_validity']],
    ['valid shorter than our quote', { validUntil: { value: '2026-11-15', source: 'x' } }, ['short_validity']],
    ['expires before the cargo is ready', { validUntil: { value: '2026-11-09', source: 'x' } }, ['expires_before_ready']],
    ['no transit, no free days', { transitDays: notStated, freeDays: notStated }, ['missing_transit', 'missing_free_days']],
    ['a charge per what?', { lines: [line({}), line({ kind: 'origin_charge', basis: 'unknown' })] }, ['unclear_basis']],
    ['no freight', { lines: [line({ kind: 'origin_charge' })] }, ['missing_freight']],
    [
      'via Khor Fakkan by truck',
      { via: { value: 'Khor Fakkan', source: 'via KFK', code: 'AEKLF' } },
      ['east_coast_routing'],
    ],
    [
      'a war-risk surcharge',
      { lines: [...offer().lines, line({ kind: 'surcharge', name: 'War Risk Surcharge', amountMinor: 5_000 })] },
      ['disruption_surcharge'],
    ],
    [
      'an emergency surcharge by its code',
      { lines: [...offer().lines, line({ kind: 'surcharge', name: 'ECS', amountMinor: 5_000 })] },
      ['disruption_surcharge'],
    ],
    [
      'a bunker surcharge is not a disruption one',
      { lines: [...offer().lines, line({ kind: 'surcharge', name: 'BAF', amountMinor: 5_000 })] },
      [],
    ],
  ])('%s', (_l, over, expected) => {
    expect(codes(offer(over))).toEqual(expected);
  });

  it.each<[string, Partial<Offer>, string | null]>([
    ['a trucking leg stated', { truckingLeg: { value: 'Khor Fakkan → Jebel Ali by truck', source: 'x' } }, 'Khor Fakkan → Jebel Ali by truck'],
    ['Fujairah in words only', { via: { value: 'Fujairah', source: 'x', code: null } }, 'Fujairah'],
    ['a land-bridge charge', { lines: [line({}), line({ kind: 'surcharge', name: 'Land bridge trucking' })] }, 'Land bridge trucking'],
    ['direct', {}, null],
  ])('east coast: %s', (_l, over, expected) => {
    expect(eastCoastRouting(offer(over))).toBe(expected);
  });
});

describe('comparing offers all-in (02 §3.7 step 6, B252)', () => {
  it('totals per container in AED, best first, and recommends the cheapest complete one', () => {
    const r = compareOffers(
      [
        o('Dear', offer({ lines: [line({ amountMinor: 150_000 }), ...offer().lines.slice(1)] })),
        o('Good', offer()),
        o('Gap', offer({ lines: [line({ amountMinor: 90_000 })] })),
      ],
      ctx,
    );
    // Good: 2 × USD 1,000 = AED 7,345 + 2 × AED 850 = AED 9,045.
    expect(r.rows.map((x) => [x.id, x.allInMinor])).toEqual([
      ['Gap', 661_050],
      ['Good', 904_500],
      ['Dear', 1_271_750],
    ]);
    expect(r.recommendedId).toBe('Good');
    expect(r.reason).toBe(
      'Cheapest complete offer at AED 9,045 all-in, valid to 30 Nov, 24 days transit. Gap is AED 2,434.50 cheaper but leaves out local charges.',
    );
  });

  it('a per-kg line on a shipment without a weight cannot be totalled and is not ranked', () => {
    const r = compareOffers([o('Kg', offer({ lines: [line({ basis: 'per_kg' })] })), o('Box', offer())], ctx);
    expect(r.rows.find((x) => x.id === 'Kg')!.allInMinor).toBeNull();
    expect(r.recommendedId).toBe('Box');
  });

  it('a currency without a rate is flagged and never recommended', () => {
    const r = compareOffers([o('Yuan', offer({ lines: [line({ currency: 'CNY' })] })), o('Usd', offer())], ctx);
    expect(r.rows.find((x) => x.id === 'Yuan')!.flags.map((f) => f.code)).toContain('no_exchange_rate');
    expect(r.recommendedId).toBe('Usd');
  });

  it('expired before the ready date is never recommended, however cheap', () => {
    const r = compareOffers(
      [
        o('Old', offer({ lines: [line({ amountMinor: 10_000 }), ...offer().lines.slice(1)], validUntil: { value: '2026-11-01', source: 'x' } })),
        o('Ok', offer()),
      ],
      ctx,
    );
    expect(r.recommendedId).toBe('Ok');
  });

  it('outliers against the others and against rate memory', () => {
    const r = compareOffers(
      [
        o('A', offer()),
        o('B', offer()),
        o('Low', offer({ lines: [line({ amountMinor: 20_000 }), ...offer().lines.slice(1)] })),
      ],
      { ...ctx, memoryMinor: 500_000 },
    );
    const low = r.rows.find((x) => x.id === 'Low')!;
    expect(low.flags.map((f) => f.code)).toEqual(['cheap_outlier', 'far_from_memory']);
    expect(r.rows.find((x) => x.id === 'A')!.flags.map((f) => f.code)).toEqual(['far_from_memory']);
  });

  it('a tie goes to the faster', () => {
    const r = compareOffers([o('Slow', offer({ transitDays: { value: 30, source: 'x' } })), o('Fast', offer())], ctx);
    expect(r.recommendedId).toBe('Fast');
  });

  it('with only incomplete offers it still recommends one and says so', () => {
    const r = compareOffers([o('Gap', offer({ lines: [line({})] }))], ctx);
    expect(r.recommendedId).toBe('Gap');
    expect(r.reason).toContain('No offer is complete');
  });

  it('nothing usable: no recommendation', () => {
    expect(compareOffers([o('X', offer({ lines: [line({ kind: 'origin_charge' })] }))], ctx).recommendedId).toBeNull();
  });
});

describe('follow-up timing in working hours (02 §3.7 step 4, B253)', () => {
  const clock = {
    timeZone: 'Asia/Dubai',
    workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as Array<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'>,
    publicHolidays: [],
    workdayStart: '08:00',
    workdayEnd: '18:00',
  };
  it.each([
    ['2 working hours after sending: wait', '2026-11-04T06:00:00Z', null, '2026-11-04T08:00:00Z', 'wait'],
    ['4 working hours after: follow up', '2026-11-04T06:00:00Z', null, '2026-11-04T10:00:00Z', 'follow_up'],
    // Sent Saturday 17:00 Dubai: 1 h Saturday, the rest on Monday (Sunday off), due Monday 11:00.
    ['over the weekend: not yet on Monday 10:00', '2026-11-07T13:00:00Z', null, '2026-11-09T06:00:00Z', 'wait'],
    ['over the weekend: Monday 11:00', '2026-11-07T13:00:00Z', null, '2026-11-09T07:00:00Z', 'follow_up'],
    ['followed up, still silent 4 h later: a person', '2026-11-04T04:00:00Z', '2026-11-04T08:00:00Z', '2026-11-04T12:00:00Z', 'flag'],
    ['followed up 1 h ago: wait', '2026-11-04T04:00:00Z', '2026-11-04T08:00:00Z', '2026-11-04T09:00:00Z', 'wait'],
  ])('%s', (_l, sent, chased, now, expected) => {
    expect(
      followUpStep({
        sentAt: new Date(sent),
        chasedAt: chased ? new Date(chased) : null,
        now: new Date(now),
        hours: 4,
        clock,
      }),
    ).toBe(expected);
  });
});
