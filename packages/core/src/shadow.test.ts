import { describe, expect, it } from 'vitest';
import {
  durationText,
  firstRequestPerThread,
  currenciesWithoutRate,
  learnedMarginRules,
  learnedMargins,
  rateBook,
  sentForLane,
  sentTotal,
  shadowCurrency,
  shadowLaneKey,
  shadowRows,
  shadowSummary,
  shipmentText,
  type ShadowObservation,
  type ShadowRequest,
} from './shadow';

const fx = { base: 'AED', rates: { USD: 3.6725, EUR: 4 }, updatedAt: null };
const TZ = 'Asia/Dubai';

const obs = (over: Partial<ShadowObservation> = {}): ShadowObservation => ({
  kind: 'bought',
  mode: 'sea_fcl',
  originCode: 'CNSHA',
  originText: 'Shanghai',
  destinationCode: 'AEJEA',
  destinationText: 'Jebel Ali',
  unit: 'per_40hc',
  equipment: '40HC',
  priceMinor: 284_000,
  currency: 'USD',
  validTo: '2026-10-31',
  observedOn: '2026-10-12',
  party: 'Sino Bridge',
  ...over,
});

const req = (over: Partial<ShadowRequest> = {}): ShadowRequest => ({
  messageId: 'm1',
  receivedAt: new Date('2026-10-09T06:00:00Z'),
  customer: 'Al Noor Trading',
  lane: { mode: 'sea_fcl', originCode: 'CNSHA', destinationCode: 'AEJEA' },
  laneText: 'Sea FCL Shanghai → Jebel Ali',
  outcome: 'priced',
  marsa: { totalMinor: 323_000, currency: 'USD', fromMemory: true, marginPercent: 13.7, marginLearned: true },
  quantity: { qty: 1, unit: 'per_40hc' },
  sent: {
    priceMinor: 325_000,
    currency: 'USD',
    unit: 'per_40hc',
    equipment: '40HC',
    sentAt: new Date('2026-10-09T09:15:00Z'),
  },
  note: null,
  draftMs: 12_000,
  ...over,
});

const NO_MARGINS = { margins: new Map(), defaultMarginPercent: 14, fx };

describe('rateBook', () => {
  it('a lane or party written only in Arabic is named by its code (the report font is Latin)', () => {
    const [lane] = rateBook([
      obs({
        originCode: 'AEJEA',
        originText: 'جبل علي',
        destinationCode: 'SADMM',
        destinationText: 'الدمام',
        party: 'شركة البركة',
      }),
    ]);
    expect(lane!.title).toBe('Jebel Ali → Dammam');
    expect(lane!.rows[0]!.party).toBe('-');
    const [unknown] = rateBook([obs({ originCode: null, originText: 'جبل علي' })]);
    expect(unknown!.title).toBe('(written in Arabic) → Jebel Ali');
  });

  it('groups by lane, busiest first, newest first inside a lane', () => {
    const book = rateBook([
      obs(),
      obs({ observedOn: '2026-10-20', priceMinor: 269_000 }),
      obs({
        kind: 'sold',
        originCode: 'AEDXB',
        originText: 'Dubai',
        destinationCode: 'DEFRA',
        destinationText: 'Frankfurt',
        mode: 'air',
        unit: 'per_shipment',
        equipment: null,
        priceMinor: 456_000,
        currency: 'AED',
        party: 'Horizon Foods',
      }),
    ]);
    expect(book.map((l) => [l.title, l.rows.length])).toEqual([
      ['Shanghai → Jebel Ali', 2],
      ['Dubai → Frankfurt', 1],
    ]);
    expect(book[0]!.rows.map((r) => r.price)).toEqual(['USD 2,690/40HC', 'USD 2,840/40HC']);
    expect(book[0]!.marginText).toBeNull();
    expect(book[1]!.rows[0]).toEqual({
      kind: 'Sold',
      party: 'Horizon Foods',
      price: 'AED 4,560 (total)',
      date: '12 Oct',
      validity: 'to 31 Oct',
    });
  });

  it('orders a lane by the day seen, across months (not by the words "9 Oct" and "29 Sep")', () => {
    const book = rateBook([
      obs({ observedOn: '2026-09-29' }),
      obs({ observedOn: '2026-10-09', priceMinor: 269_000 }),
    ]);
    expect(book[0]!.rows.map((r) => r.date)).toEqual(['9 Oct', '29 Sep']);
  });

  it('keeps places without a code apart by their words', () => {
    const book = rateBook([
      obs({ originCode: null, originText: 'Some Town' }),
      obs({ originCode: null, originText: 'some town' }),
    ]);
    expect(book).toHaveLength(1);
  });
});

describe('sentTotal', () => {
  it.each([
    [
      'a total as written',
      { sent: { ...req().sent!, unit: 'per_shipment' as const, priceMinor: 581_600, currency: 'AED' } },
      581_600,
    ],
    ['a container price × containers', { quantity: { qty: 2, unit: 'per_40hc' as const } }, 650_000],
    ['another container size', { quantity: { qty: 1, unit: 'per_20' as const } }, null],
    [
      'per kg × chargeable kg',
      {
        lane: { mode: 'air' as const, originCode: 'AEDXB', destinationCode: 'SARUH' },
        quantity: { qty: 480, unit: 'per_kg' as const },
        sent: { ...req().sent!, unit: 'per_kg' as const, priceMinor: 1_250, currency: 'AED' },
      },
      600_000,
    ],
    ['no quantity', { quantity: null }, null],
    [
      'mixed container sizes (no quantity to compare)',
      { quantity: { qty: 0, unit: 'per_40hc' as const } },
      null,
    ],
    ['nothing sent', { sent: null }, null],
    [
      'their surcharges count: 2 × (USD 3,000 + THC USD 150) + B/L USD 50',
      {
        quantity: { qty: 2, unit: 'per_40hc' as const },
        sent: {
          ...req().sent!,
          priceMinor: 300_000,
          surcharges: [
            {
              code: 'THC',
              name: 'THC',
              basis: 'per_container' as const,
              amountMinor: 15_000,
              currency: 'USD',
            },
            {
              code: 'BL',
              name: 'B/L fee',
              basis: 'per_shipment' as const,
              amountMinor: 5_000,
              currency: 'USD',
            },
          ],
        },
      },
      635_000,
    ],
  ])('%s', (_, over, total) => {
    expect(sentTotal({ ...req(), ...over })).toBe(total);
  });
});

describe('shadowRows', () => {
  it("compares in Marsa's currency, the one the forwarder quoted in: Marsa − sent, said as lower or higher", () => {
    const [row] = shadowRows([req()], fx, TZ);
    expect(row).toEqual({
      date: '9 Oct',
      customer: 'Al Noor Trading',
      lane: 'Sea FCL Shanghai → Jebel Ali',
      shipment: '1 × 40HC',
      sent: 'USD 3,250',
      marsa: 'USD 3,230',
      margin: '14% (learned)',
      difference: 'USD 20 lower',
      differenceMinor: -2_000,
      // USD 20 × 3.6725.
      differenceBaseMinor: -7_345,
      differencePercent: (-2_000 / 325_000) * 100,
      theirTime: '3 h 15 min',
      marsaTime: '12 s',
      note: null,
    });
  });

  it('converts when Marsa drafted in another currency, and says "higher"', () => {
    const marsa = {
      totalMinor: 1_200_000,
      currency: 'AED',
      fromMemory: true,
      marginPercent: 14,
      marginLearned: false,
    };
    const [row] = shadowRows([req({ marsa })], fx, TZ);
    // USD 3,250 = AED 11,935.63.
    expect(row).toMatchObject({
      difference: 'AED 64.37 higher',
      differenceMinor: 6_437,
      margin: '14% (settings)',
    });
  });

  it('says why when Marsa did not price, and when nothing was sent', () => {
    const rows = shadowRows(
      [
        req({ messageId: 'a', outcome: 'no_rate', marsa: null }),
        req({
          messageId: 'b',
          outcome: 'ask_customer',
          marsa: null,
          sent: null,
          quantity: null,
          note: 'Asked for: weight',
        }),
        req({ messageId: 'c', outcome: 'hand_to_person', marsa: null, note: 'No exchange rate for EUR' }),
        // A rate existed but could not be used: the cell says so, the reason goes under the table.
        req({
          messageId: 'd',
          outcome: 'no_rate',
          marsa: null,
          note: 'Several container sizes (40HC, 20GP): a remembered rate prices one size, a person the rest',
        }),
      ],
      fx,
      TZ,
    );
    expect(
      rows.map((r) => [r.marsa, r.sent, r.shipment, r.margin, r.difference, r.theirTime, r.note]),
    ).toEqual([
      ['No bought rate yet', 'USD 3,250', '1 × 40HC', '-', '-', '3 h 15 min', null],
      ['Asks for details', 'Not found', '-', '-', '-', '-', 'Asked for: weight'],
      ['Left to a person', 'USD 3,250', '1 × 40HC', '-', '-', '3 h 15 min', 'No exchange rate for EUR'],
      [
        'See below',
        'USD 3,250',
        '1 × 40HC',
        '-',
        '-',
        '3 h 15 min',
        'Several container sizes (40HC, 20GP): a remembered rate prices one size, a person the rest',
      ],
    ]);
  });

  it('shows a price it cannot compare as written, with no difference', () => {
    const [row] = shadowRows([req({ quantity: { qty: 1, unit: 'per_20' } })], fx, TZ);
    expect(row).toMatchObject({ sent: 'USD 3,250/40HC', difference: '-', differenceMinor: null });
  });

  it('a currency without an exchange rate is not compared', () => {
    const [row] = shadowRows([req({ sent: { ...req().sent!, currency: 'CNY' } })], fx, TZ);
    expect(row!.differenceMinor).toBeNull();
  });
});

describe('shipmentText', () => {
  const lcl = { mode: 'sea_lcl' as const, originCode: 'AEJEA', destinationCode: 'SADMM' };
  const air = { mode: 'air' as const, originCode: 'AEDXB', destinationCode: 'DEFRA' };
  it.each([
    ['containers', { quantity: { qty: 2, unit: 'per_40hc' as const } }, '2 × 40HC'],
    ['LCL', { lane: lcl, quantity: { qty: 7.2, unit: null } }, '7.2 W/M'],
    ['air', { lane: air, quantity: { qty: 480, unit: 'per_kg' as const } }, '480 kg'],
    ['not complete', { quantity: null }, '-'],
    ['mixed sizes', { quantity: { qty: 0, unit: 'per_40hc' as const } }, '-'],
  ])('%s', (_, over, text) => expect(shipmentText({ ...req(), ...over })).toBe(text));
});

describe('learnedMargins', () => {
  const nsa = (over: Partial<ShadowObservation>) =>
    obs({
      originCode: 'AEJEA',
      originText: 'Jebel Ali',
      destinationCode: 'INNSA',
      destinationText: 'Nhava Sheva',
      unit: 'per_20',
      equipment: '20GP',
      validTo: null,
      ...over,
    });
  const history = [
    nsa({ kind: 'sold', priceMinor: 69_000, observedOn: '2026-10-01' }), // nothing bought yet: no pair
    nsa({ kind: 'bought', priceMinor: 45_000, observedOn: '2026-10-02', validTo: '2026-11-04' }),
    nsa({ kind: 'sold', priceMinor: 69_500, observedOn: '2026-10-08' }), // 695 / 450 → 54.4%
    nsa({ kind: 'sold', priceMinor: 70_000, observedOn: '2026-10-11' }), // 700 / 450 → 55.6%
    nsa({
      kind: 'bought',
      priceMinor: 78_000,
      unit: 'per_40hc',
      equipment: '40HC',
      observedOn: '2026-10-02',
    }),
  ];
  const key = shadowLaneKey({ mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'INNSA' });

  it('pairs each sold price with the latest bought price of the same unit, and takes the median', () => {
    expect(learnedMargins(history, fx).get(key)).toEqual({ percent: 55, pairs: 2 });
  });

  it('as of a day: only what was sold before it, so a request never learns from its own answer', () => {
    expect(learnedMargins(history, fx, '2026-10-08').get(key)).toBeUndefined();
    expect(learnedMargins(history, fx, '2026-10-09').get(key)).toEqual({ percent: 54.4, pairs: 1 });
  });

  it('converts currencies, and skips stale, expired, implausible or unconvertible pairs', () => {
    const lane = shadowLaneKey({ mode: 'sea_fcl', originCode: 'CNSHA', destinationCode: 'AEJEA' });
    const margin = (list: ShadowObservation[]) => learnedMargins(list, fx).get(lane);
    const sold = (priceMinor: number) => obs({ kind: 'sold', priceMinor, observedOn: '2026-10-05' });
    // EUR 2,000 (AED 8,000) bought, USD 2,500 (AED 9,181.25) sold → 14.8%.
    expect(
      margin([
        obs({ priceMinor: 200_000, currency: 'EUR', observedOn: '2026-10-01', validTo: null }),
        sold(250_000),
      ]),
    ).toEqual({ percent: 14.8, pairs: 1 });
    expect(margin([obs({ observedOn: '2026-08-01', validTo: null }), sold(300_000)])).toBeUndefined();
    expect(margin([obs({ observedOn: '2026-10-01', validTo: '2026-10-03' }), sold(300_000)])).toBeUndefined();
    expect(margin([obs({ observedOn: '2026-10-01' }), sold(200_000)])).toBeUndefined();
    expect(margin([obs({ observedOn: '2026-10-01' }), sold(2_000_000)])).toBeUndefined();
    expect(margin([obs({ observedOn: '2026-10-01', currency: 'CNY' }), sold(300_000)])).toBeUndefined();
  });

  it('compares all-in prices: a surcharge on the bought rate is cost, as the engine marks it up', () => {
    // Bought USD 1,500 + BAF 300, sold USD 2,100 all-in: 2,100 / 1,800 → 16.7%, not 2,100 / 1,500 → 40%.
    const lane = shadowLaneKey({ mode: 'sea_fcl', originCode: 'CNSHA', destinationCode: 'AEJEA' });
    const baf = {
      code: 'BAF',
      name: 'BAF',
      basis: 'per_container' as const,
      amountMinor: 30_000,
      currency: 'USD',
    };
    const list = [
      obs({ priceMinor: 150_000, observedOn: '2026-10-01', validTo: null, surcharges: [baf] }),
      obs({ kind: 'sold', priceMinor: 210_000, observedOn: '2026-10-05' }),
    ];
    expect(learnedMargins(list, fx).get(lane)).toEqual({ percent: 16.7, pairs: 1 });
    // The same currency on both sides needs no exchange rate.
    expect(learnedMargins(list, { base: 'AED', rates: {} }).get(lane)).toEqual({
      percent: 16.7,
      pairs: 1,
    });
    // A charge that is not per container cannot be folded into a container price: no pair, no guess.
    const perShipment = { ...baf, basis: 'per_shipment' as const };
    expect(
      learnedMargins([{ ...list[0]!, surcharges: [perShipment] }, list[1]!], fx).get(lane),
    ).toBeUndefined();
  });

  it('becomes lane rules above every configured rule; a lane known only by words has none', () => {
    const rules = learnedMarginRules(
      new Map([
        [key, { percent: 55, pairs: 2 }],
        ['air|some town|DEFRA', { percent: 30, pairs: 1 }],
      ]),
    );
    expect(rules).toEqual([
      {
        scope: 'lane',
        mode: 'sea_fcl',
        customerId: null,
        originCode: 'AEJEA',
        destinationCode: 'INNSA',
        markupType: 'percent',
        markupValue: 55,
        minMarginMinor: null,
        floorPercent: null,
        priority: Number.MAX_SAFE_INTEGER,
      },
    ]);
  });

  it('shows on the rate book lane', () => {
    const book = rateBook(history, learnedMargins(history, fx));
    expect(book[0]!.marginText).toBe('your margin 55%');
  });
});

describe('shadowCurrency', () => {
  const lane = { mode: 'sea_fcl' as const, originCode: 'CNSHA', destinationCode: 'AEJEA' };
  const sold = [
    obs({ kind: 'sold', currency: 'USD', observedOn: '2026-10-01' }),
    obs({
      kind: 'sold',
      currency: 'USD',
      observedOn: '2026-10-02',
      originCode: 'CNNGB',
      originText: 'Ningbo',
    }),
    obs({
      kind: 'sold',
      currency: 'AED',
      observedOn: '2026-10-03',
      mode: 'air',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
    }),
  ];
  it.each([
    ["the forwarder's own answer", { sentCurrency: 'EUR' }, 'EUR'],
    ['what they usually quote the lane in', {}, 'USD'],
    ['else the mode', { lane: { ...lane, originCode: 'CNQIN' } }, 'USD'],
    ['nothing sold before that day', { before: '2026-10-01' }, 'AED'],
    ['no lane', { lane: null }, 'AED'],
  ])('%s', (_, over, currency) =>
    expect(
      shadowCurrency(sold, { lane, before: '2026-10-10', sentCurrency: null, fallback: 'AED', ...over }),
    ).toBe(currency),
  );
});

describe('shadowSummary', () => {
  it('says what Marsa did, how fast, whose margins, how close, the biggest gaps and the lanes', () => {
    const m = (totalMinor: number) => ({
      totalMinor,
      currency: 'USD',
      fromMemory: true,
      marginPercent: 14,
      marginLearned: true,
    });
    const requests = [
      req({ messageId: '1' }), // USD 20 lower: within 5%
      req({ messageId: '2', marsa: m(250_000), customer: 'Desert Rose' }), // USD 750 lower
      req({ messageId: '3', marsa: m(360_000), customer: 'Coral' }), // USD 350 higher
      req({
        messageId: '4',
        lane: { mode: 'air', originCode: 'AEDXB', destinationCode: 'GBLHR' },
        laneText: 'Air DXB → LHR',
        outcome: 'no_rate',
        marsa: null,
        sent: null,
        draftMs: 4_000,
      }),
      req({ messageId: '5', outcome: 'ask_customer', marsa: null, sent: null, lane: null, draftMs: 3_000 }),
    ];
    const rows = shadowRows(requests, fx, TZ);
    const margins = new Map([[shadowLaneKey(requests[0]!.lane!), { percent: 13.7, pairs: 3 }]]);
    const s = shadowSummary(requests, [obs()], rows, { margins, defaultMarginPercent: 14, fx });
    expect(s).toMatchObject({
      requests: 5,
      priced: 3,
      asked: 1,
      noRate: 1,
      sentFound: 3,
      lanesAsked: 2,
      lanesWithBought: 1,
    });
    expect(s.lines).toEqual([
      '5 quote requests found: Marsa drafted a price for 3, asked the customer for details on 1 and had no bought rate yet for 1.',
      'You replied in 3 h 15 min (the median of the 3 replies found); Marsa drafted in 12 s.',
      'Marsa priced with your own margins: learned on 1 lane from 3 quotes where it saw both your buying and your selling price (typically 14%). Where it had none yet, it used the margins in your settings (14% by default).',
      'Against your own quotes (3 comparable): Marsa within 5% on 1, lower on 1, higher on 1.',
      // Al Noor's USD 20 (0.6%) is the same answer, not a gap.
      'Biggest gaps: Desert Rose, Sea FCL Shanghai → Jebel Ali, 9 Oct (Marsa USD 750 lower); Coral, Sea FCL Shanghai → Jebel Ali, 9 Oct (Marsa USD 350 higher).',
      'For 1 request Marsa had no bought rate yet on the day; it now has one for 1 of the 2 lanes asked about.',
    ]);
  });

  it('speaks of the margins the rows were priced with, not those learned after them', () => {
    // Every pair falls after the requests: each row carries the settings' 14%, so the summary says so.
    const requests = [req({ marsa: { ...req().marsa!, marginPercent: 14, marginLearned: false } })];
    const margins = new Map([[shadowLaneKey(requests[0]!.lane!), { percent: 55, pairs: 3 }]]);
    const s = shadowSummary(requests, [obs()], shadowRows(requests, fx, TZ), {
      margins,
      defaultMarginPercent: 14,
      fx,
    });
    expect(s.lines).toContain(
      'Marsa saw both your buying and your selling price on 1 lane only after these requests, so it priced them with the margins in your settings (14% by default).',
    );
    expect(s.lines.join(' ')).not.toContain('typically 55%');
  });

  it('a rate it could not use counts as left to a person, not as no bought rate', () => {
    const requests = [req({ outcome: 'no_rate', marsa: null, note: 'Several container sizes (40HC, 20GP)' })];
    const s = shadowSummary(requests, [obs()], shadowRows(requests, fx, TZ), NO_MARGINS);
    expect(s.lines[0]).toBe('1 quote request found: Marsa left 1 to a person.');
    expect(s.noRate).toBe(0);
  });

  it('with no learned margin it says the settings were used; a sold price alone is no bought rate', () => {
    const requests = [req({ outcome: 'no_rate', marsa: null })];
    const s = shadowSummary(requests, [obs({ kind: 'sold' })], shadowRows(requests, fx, TZ), NO_MARGINS);
    expect(s.lanesWithBought).toBe(0);
    expect(s.lines).toContain(
      'No lane had both your buying and your selling price yet, so Marsa used the margins in your settings (14% by default).',
    );
  });
});

describe('durationText', () => {
  it.each([
    [800, '1 s'],
    [12_000, '12 s'],
    [45 * 60_000, '45 min'],
    [190 * 60_000, '3 h 10 min'],
    [120 * 60_000, '2 h'],
    [3 * 86_400_000, '3 days'],
  ])('%d ms → %s', (ms, text) => expect(durationText(ms)).toBe(text));
});

describe('report branches', () => {
  it('orders lanes of equal size by the latest price, then by key; a price without a party or validity', () => {
    const book = rateBook([
      obs({
        originCode: 'CNNGB',
        originText: 'Ningbo',
        observedOn: '2026-10-01',
        party: null,
        validTo: null,
      }),
      obs({ originCode: 'CNSHK', originText: 'Shekou', observedOn: '2026-10-20' }),
      obs({ originCode: 'CNQIN', originText: 'Qingdao', observedOn: '2026-10-20' }),
      obs({ originCode: 'CNQIN', originText: 'Qingdao', observedOn: '2026-10-20', priceMinor: 1 }),
    ]);
    expect(book.map((l) => l.title)).toEqual([
      'Qingdao → Jebel Ali',
      'Shekou → Jebel Ali',
      'Ningbo → Jebel Ali',
    ]);
    expect(book.at(-1)!.rows[0]).toMatchObject({ party: '-', validity: '-' });
    const ties = rateBook([
      obs({ originCode: 'CNAAA', originText: 'A' }),
      obs({ originCode: 'CNBBB', originText: 'B' }),
    ]);
    expect(ties.map((l) => l.title)).toEqual(['A → Jebel Ali', 'B → Jebel Ali']);
  });

  it('compares a per-unit price when Marsa priced no unit of its own (LCL W/M)', () => {
    expect(
      sentTotal({
        lane: { mode: 'sea_lcl', originCode: 'AEJEA', destinationCode: 'SADMM' },
        quantity: { qty: 7.2, unit: null },
        sent: { priceMinor: 6_500, currency: 'USD', unit: 'per_wm', equipment: null, sentAt: new Date() },
      }),
    ).toBe(46_800);
  });

  it('a request without a lane counts for no lane, and with no differences there is no "biggest" line', () => {
    const s = shadowSummary(
      [req({ lane: null, outcome: 'ask_customer', marsa: null, sent: null })],
      [],
      [],
      NO_MARGINS,
    );
    expect(s).toMatchObject({ lanesAsked: 0, lanesWithBought: 0, biggest: [] });
    expect(s.lines).toEqual([
      '1 quote request found: Marsa asked the customer for details on 1.',
      'No lane had both your buying and your selling price yet, so Marsa used the margins in your settings (14% by default).',
    ]);
  });

  it('the same price sent and drafted reads "Same"', () => {
    const [row] = shadowRows(
      [req({ sent: { ...req().sent!, priceMinor: 323_000, unit: 'per_shipment' } })],
      fx,
      TZ,
    );
    expect(row!.difference).toBe('Same');
  });
});

describe("the forwarder's quote for the lane asked (sentForLane)", () => {
  const frankfurt = { mode: 'air' as const, originCode: 'AEDXB', destinationCode: 'DEFRA' };
  const london = { ...frankfurt, destinationCode: 'GBLHR' };
  // One reply priced both lanes; the thread is ordered first reply first, cheapest first.
  const sold = [
    { ...london, priceMinor: 875 },
    { ...frankfurt, priceMinor: 960 },
  ];
  it('takes the price of the lane asked, not the cheapest in the reply', () => {
    expect(sentForLane(sold, frankfurt)?.priceMinor).toBe(960);
    expect(sentForLane(sold, london)?.priceMinor).toBe(875);
    expect(sentForLane(sold, { ...frankfurt, destinationCode: 'FRCDG' })).toBeNull();
  });
  it('without a lane: theirs only when the whole thread priced one lane', () => {
    expect(sentForLane(sold, null)).toBeNull();
    expect(sentForLane([sold[1]!, { ...frankfurt, priceMinor: 940 }], null)?.priceMinor).toBe(960);
    expect(sentForLane([], frankfurt)).toBeNull();
  });
});

describe('learnedMargins on the same day', () => {
  it('a rate that came in after the quote that day was not its cost', () => {
    const at = (h: number) => new Date(`2026-10-17T${String(h).padStart(2, '0')}:00:00Z`);
    const lane = shadowLaneKey({ mode: 'sea_fcl', originCode: 'CNSHA', destinationCode: 'AEJEA' });
    const quote = obs({ kind: 'sold', priceMinor: 300_000, observedOn: '2026-10-17', observedAt: at(9) });
    const later = obs({ observedOn: '2026-10-17', observedAt: at(15), validTo: null });
    const earlier = obs({ observedOn: '2026-10-17', observedAt: at(8), validTo: null });
    expect(learnedMargins([quote, later], fx).get(lane)).toBeUndefined();
    expect(learnedMargins([quote, earlier], fx).get(lane)).toEqual({ percent: 5.6, pairs: 1 });
  });
});

describe('currencies without an exchange rate', () => {
  it('are listed, and the summary says to add them first', () => {
    const list = [obs({ currency: 'EUR' }), obs({ currency: 'CNY' }), obs({ currency: 'AED' }), obs()];
    expect(currenciesWithoutRate(list, { base: 'AED', rates: { USD: 3.6725 } })).toEqual(['CNY', 'EUR']);
    const s = shadowSummary([], list, [], { ...NO_MARGINS, fx: { base: 'AED', rates: { USD: 3.6725 } } });
    expect(s.lines[0]).toBe(
      'Prices in CNY and EUR could not be converted: add their exchange rates in Settings › Invoices and run the shadow run again.',
    );
    expect(shadowSummary([], [obs()], [], NO_MARGINS).lines[0]).not.toContain('could not be converted');
  });
});

describe('firstRequestPerThread', () => {
  it('keeps the first request of each thread; a request with no thread stands alone', () => {
    const rows = [
      { id: 'a', threadId: 't1' },
      { id: 'b', threadId: 't2' },
      { id: 'c', threadId: 't1' }, // "Can you do better?" in the same thread
      { id: 'd', threadId: null },
      { id: 'e', threadId: null },
    ];
    expect(firstRequestPerThread(rows).map((r) => r.id)).toEqual(['a', 'b', 'd', 'e']);
  });
});
