import { describe, expect, it } from 'vitest';
import {
  advisoryPlaces,
  impactHeadline,
  isAdvisoryEmail,
  matchAdvisory,
  sameCarrier,
  surchargeLines,
  unitsFor,
  withPassThrough,
  type Advisory,
  type AdvisoryItem,
  type OfferForMatch,
  type QuoteForMatch,
  type ShipmentForMatch,
} from './advisories';

const ctx = { fx: { base: 'AED', rates: { USD: 3.6725 } }, currency: 'AED', today: '2026-10-27' };
const item = (over: Partial<AdvisoryItem>): AdvisoryItem => ({
  change: 'surcharge',
  title: 'Emergency Operations Surcharge',
  amountMinor: 15_000,
  currency: 'USD',
  basis: 'per_20',
  ports: ['AEJEA'],
  cargo: [],
  effectiveDate: '2026-11-01',
  source: 'EOS USD 150/20ft from 1 Nov',
  ...over,
});
const advisory = (items: AdvisoryItem[]): Advisory => ({
  carrierName: 'Meridian Container Line',
  advisoryDate: '2026-10-25',
  effectiveDate: '2026-11-01',
  items,
});
const quote = (over: Partial<QuoteForMatch>): QuoteForMatch => ({
  id: 'q1',
  number: 'Q-1180',
  customerId: 'c1',
  customerName: 'Al Noor Trading',
  carriers: ['Meridian Container Line'],
  originCode: 'AEJEA',
  destinationCode: 'DEHAM',
  viaCodes: [],
  containers: [{ type: '20GP', count: 2 }],
  cargo: [],
  validUntil: '2026-11-10',
  status: 'sent',
  ...over,
});
const shipment = (over: Partial<ShipmentForMatch>): ShipmentForMatch => ({
  id: 's1',
  ref: 'KCS-10400',
  customerId: 'c2',
  customerName: 'Gulf Steel Works',
  carrier: 'Meridian Container Line',
  originCode: 'CNSHA',
  destinationCode: 'AEJEA',
  containers: [{ type: '40HC', count: 1 }],
  cargo: [],
  etd: '2026-10-20',
  eta: '2026-11-08',
  departed: true,
  ...over,
});
const offer = (over: Partial<OfferForMatch>): OfferForMatch => ({
  id: 'o1',
  ref: 'RR-1002',
  supplierName: 'Meridian Container Line',
  quoteNumber: 'Q-1195',
  originCode: 'AEJEA',
  destinationCode: 'NLRTM',
  viaCode: null,
  containers: [{ type: "20'", count: 2 }],
  validUntil: '2026-11-20',
  ...over,
});

describe('carrier names (B264)', () => {
  it.each([
    ['Meridian Container Line', 'meridian container line', true],
    ['Meridian Container Line LLC', 'Meridian Container Line', true],
    ['Meridian Container Line', 'Saltmarsh Shipping', false],
    [null, 'Meridian', false],
  ])('%j vs %j', (a, b, same) => {
    expect(sameCarrier(a, b)).toBe(same);
  });
});

describe('units by basis (B264)', () => {
  const mixed = [
    { type: '20GP', count: 2 },
    { type: '40HC', count: 1 },
  ];
  it.each([
    ['per_container', 3],
    ['per_20', 2],
    ['per_40', 1],
    ['per_teu', 4],
    ['per_bl', 1],
    ['unknown', null],
  ] as const)('%s → %s', (basis, n) => {
    expect(unitsFor(basis, mixed)).toBe(n);
  });
  it('per container with no containers known: cannot count', () => {
    expect(unitsFor('per_container', [])).toBeNull();
  });
});

describe('who an advisory affects (B264)', () => {
  it('a sent quote, valid past the date, on an affected port: the surcharge in AED', () => {
    const r = matchAdvisory(advisory([item({})]), { quotes: [quote({})], shipments: [], offers: [] }, ctx);
    expect(r).toEqual([
      {
        subjectType: 'quote',
        subjectId: 'q1',
        label: 'Q-1180',
        customerId: 'c1',
        customerName: 'Al Noor Trading',
        reasons: ["Emergency Operations Surcharge USD 150 per 20' from 1 Nov"],
        items: [0],
        // 2 × USD 150 = AED 1,101.75.
        impactMinor: 110_175,
      },
    ]);
  });

  it.each<[string, Partial<QuoteForMatch>]>([
    ['another carrier', { carriers: ['Saltmarsh Shipping'] }],
    ['accepted', { status: 'won' }],
    ['a draft never sent', { status: 'pending_approval' }],
    ['expired', { validUntil: '2026-10-20' }],
    ['valid only until before the date', { validUntil: '2026-10-30' }],
    ['another port', { originCode: 'AEAUH', destinationCode: 'DEHAM' }],
  ])('a quote not affected: %s', (_l, over) => {
    expect(
      matchAdvisory(advisory([item({})]), { quotes: [quote(over)], shipments: [], offers: [] }, ctx),
    ).toEqual([]);
  });

  it('a surcharge hits a shipment not yet sailed; a port change one not yet arrived', () => {
    const port = item({
      change: 'port_change',
      title: 'Jebel Ali calls move to Khor Fakkan',
      amountMinor: null,
      currency: null,
      basis: 'unknown',
    });
    const sailed = shipment({});
    const toSail = shipment({
      id: 's2',
      ref: 'KCS-10401',
      departed: false,
      etd: '2026-11-03',
      originCode: 'AEJEA',
      destinationCode: 'INNSA',
      containers: [{ type: '20GP', count: 1 }],
    });
    const r = matchAdvisory(
      advisory([item({}), port]),
      { quotes: [], shipments: [sailed, toSail], offers: [] },
      ctx,
    );
    expect(r.map((x) => [x.label, x.reasons])).toEqual([
      ['KCS-10400', ['Jebel Ali calls move to Khor Fakkan from 1 Nov']],
      [
        'KCS-10401',
        [
          "Emergency Operations Surcharge USD 150 per 20' from 1 Nov",
          'Jebel Ali calls move to Khor Fakkan from 1 Nov',
        ],
      ],
    ]);
    // A 40HC has no 20' units: USD 150 per 20' is nothing for it, the port change has no amount.
    expect(r[0]!.impactMinor).toBe(0);
  });

  it('an amount not stated: listed, its impact unknown', () => {
    const r = matchAdvisory(
      advisory([item({ amountMinor: null, currency: null })]),
      { quotes: [quote({})], shipments: [], offers: [] },
      ctx,
    );
    expect(r[0]).toMatchObject({
      reasons: ['Emergency Operations Surcharge (amount not stated) from 1 Nov'],
      impactMinor: null,
    });
  });

  it('cargo-specific items: a DG booking suspension hits DG cargo only', () => {
    const suspend = item({
      change: 'booking_suspension',
      title: 'DG bookings suspended',
      amountMinor: null,
      currency: null,
      basis: 'unknown',
      cargo: ['dg'],
      ports: [],
    });
    const r = matchAdvisory(
      advisory([suspend]),
      {
        quotes: [quote({}), quote({ id: 'q2', number: 'Q-1181', cargo: ['dg'] })],
        shipments: [],
        offers: [],
      },
      ctx,
    );
    expect(r.map((x) => x.label)).toEqual(['Q-1181']);
  });

  it('an open supplier offer from the carrier, still valid; with a currency without a rate the impact is unknown', () => {
    const r = matchAdvisory(
      advisory([item({ ports: ['NLRTM'] })]),
      { quotes: [], shipments: [], offers: [offer({}), offer({ id: 'o2', validUntil: '2026-10-01' })] },
      ctx,
    );
    expect(r.map((x) => [x.label, x.impactMinor])).toEqual([['RR-1002 (Meridian Container Line)', 110_175]]);
    const eur = matchAdvisory(
      advisory([item({ ports: ['NLRTM'], currency: 'EUR' })]),
      { quotes: [], shipments: [], offers: [offer({})] },
      ctx,
    );
    expect(eur[0]!.impactMinor).toBeNull();
  });

  it('the headline counts by kind', () => {
    const impacts = matchAdvisory(
      advisory([item({ ports: [] })]),
      {
        quotes: [quote({}), quote({ id: 'q2', number: 'Q-1182' })],
        shipments: [
          shipment({ departed: false, etd: '2026-11-05', containers: [{ type: '20GP', count: 1 }] }),
        ],
        offers: [offer({})],
      },
      ctx,
    );
    expect(impactHeadline('Meridian Container Line', impacts)).toBe(
      'Meridian Container Line update: 2 open quotes, 1 shipment, 1 supplier offer affected',
    );
    expect(impactHeadline('Meridian Container Line', [])).toBe(
      'Meridian Container Line update: nothing of yours affected',
    );
  });
});

describe('a revised quote passes the surcharge on at cost (B264)', () => {
  const a = advisory([
    item({}),
    item({
      change: 'port_change',
      title: 'Jebel Ali calls move to Khor Fakkan',
      amountMinor: null,
      currency: null,
    }),
    item({ title: 'Peak season surcharge', amountMinor: null, currency: null }),
  ]);
  it('one cost line per priced item, in the quote currency; the others are not priced', () => {
    const lines = surchargeLines(a, [0, 1, 2], [{ type: '20GP', count: 2 }], {
      fx: ctx.fx,
      currency: 'AED',
      vatCategory: 'zero',
    });
    expect(lines).toEqual([
      {
        code: 'SUR',
        label: 'Emergency Operations Surcharge from 1 Nov',
        basis: "2 × USD 150 per 20', Meridian Container Line, at cost",
        costMinor: 110_175,
        vatCategory: 'zero',
      },
    ]);
  });

  it('sell equals cost: the total grows by the surcharge, the margin stays', () => {
    const option = {
      id: 'A',
      label: 'Option A',
      routing: 'direct',
      transitDays: 24,
      carrier: 'Meridian Container Line',
      currency: 'AED',
      costMinor: 1_000_000,
      totalMinor: 1_140_000,
      marginMinor: 140_000,
      markupPercent: 14,
      lines: [],
      rateRefs: [],
      rateValidTo: '2026-11-30',
      pivot: false,
      recommended: true,
    };
    const lines = surchargeLines(a, [0], [{ type: '20GP', count: 2 }], {
      fx: ctx.fx,
      currency: 'AED',
      vatCategory: 'zero',
    });
    const r = withPassThrough(option, lines);
    expect(r).toMatchObject({
      costMinor: 1_110_175,
      totalMinor: 1_250_175,
      marginMinor: 140_000,
      markupPercent: 12.6,
    });
    expect(r.lines.at(-1)).toMatchObject({ code: 'SUR', costMinor: 110_175, sellMinor: 110_175 });
    expect(withPassThrough(option, [])).toBe(option);
  });
});

describe('the places an advisory names (B264)', () => {
  it.each<[string[], string[], string[]]>([
    [['Jebel Ali'], ['AEJEA'], []],
    [['Jebel Ali', 'Rotterdam'], ['AEJEA', 'NLRTM'], []],
    [['UAE'], ['AE'], []],
    [['all Arabian Gulf ports'], ['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'IQ', 'IR'], []],
    [['all ports'], [], []],
    [['Bandar Nowhere'], [], ['Bandar Nowhere']],
    [['Kingdom of Saudi Arabia (Dammam, Jubail)'], ['SADMM', 'SAJUB'], []],
    [['United Arab Emirates', 'Oman'], ['AE', 'OM'], []],
    [['Kingdom of Bahrain'], ['BH'], []],
  ])('%j → %j', (words, ports, unplaced) => {
    expect(advisoryPlaces(words)).toEqual({ ports, unplaced });
  });

  it('a country matches its ports; an item placed nowhere code knows matches nothing', () => {
    const subjects = { quotes: [quote({})], shipments: [], offers: [] };
    expect(matchAdvisory(advisory([item({ ports: ['AE'] })]), subjects, ctx)).toHaveLength(1);
    expect(matchAdvisory(advisory([item({ ports: [], unplaced: ['Upper Gulf'] })]), subjects, ctx)).toEqual(
      [],
    );
  });
});

describe('an advisory email, by code (B264)', () => {
  it.each<[string, string, string | null, boolean]>([
    ['Customer Advisory: Emergency Operations Surcharge', 'EOS USD 150 per 20ft', null, true],
    ['Operational update', 'Jebel Ali calls omitted on the AGX service', 'carrier', true],
    ['Weekly newsletter', 'Read our customer advisory archive', null, false],
    ['RE: [RR-1002] Rate request', 'Ocean freight USD 1,100, BAF included', 'carrier', false],
    ['Hello', 'Please see the service update: bookings suspended to Umm Qasr', 'carrier', true],
    ['Hello', 'Please see the service update: bookings suspended to Umm Qasr', 'customer', false],
  ])('%s → %s', (subject, body, senderKind, expected) => {
    expect(isAdvisoryEmail({ subject, body, senderKind })).toBe(expected);
  });
});

describe('a surcharge for another size', () => {
  it("does not touch a job of 20' boxes only", () => {
    const r = matchAdvisory(
      advisory([item({}), item({ amountMinor: 30_000, basis: 'per_40' })]),
      { quotes: [quote({})], shipments: [], offers: [] },
      ctx,
    );
    expect(r[0]!.reasons).toEqual(["Emergency Operations Surcharge USD 150 per 20' from 1 Nov"]);
    expect(r[0]!.items).toEqual([0]);
  });
});

describe('advisory edge branches (B264)', () => {
  const undated = (items: AdvisoryItem[]): Advisory => ({
    carrierName: 'Meridian Container Line',
    advisoryDate: null,
    effectiveDate: null,
    items,
  });

  it('counts TEU only when the job has containers; no basis, no date and general cargo read plainly', () => {
    expect(unitsFor('per_teu', [])).toBeNull();
    expect(
      unitsFor('per_teu', [
        { type: '40HC', count: 1 },
        { type: '20GP', count: 1 },
      ]),
    ).toBe(3);
    const r = matchAdvisory(
      undated([item({ basis: 'unknown', effectiveDate: null, cargo: ['general'] })]),
      { quotes: [quote({})], shipments: [shipment({ departed: false, etd: null })], offers: [] },
      ctx,
    );
    // An amount with no basis: named, not priced; no date anywhere: no "from".
    expect(r.map((x) => [x.label, x.reasons, x.impactMinor])).toEqual([
      ['Q-1180', ['Emergency Operations Surcharge USD 150'], null],
      ['KCS-10400', ['Emergency Operations Surcharge USD 150'], null],
    ]);
  });

  it('another carrier’s shipments and offers, and subjects no item applies to, are left out', () => {
    const r = matchAdvisory(
      advisory([item({ ports: ['NLRTM'] })]),
      {
        quotes: [],
        shipments: [
          shipment({ carrier: 'Saltmarsh Shipping' }),
          shipment({
            id: 's3',
            ref: 'KCS-10402',
            departed: false,
            etd: '2026-11-04',
            containers: [{ type: '20GP', count: 1 }],
          }),
        ],
        offers: [
          offer({ supplierName: 'Saltmarsh Shipping' }),
          offer({ id: 'o2', destinationCode: 'INNSA' }),
        ],
      },
      ctx,
    );
    expect(r).toEqual([]);
  });

  it('surcharge lines skip what cannot be counted or converted, and an undated one has no "from"', () => {
    const a = undated([item({ effectiveDate: null }), item({ basis: 'per_40' }), item({ currency: 'EUR' })]);
    const lines = surchargeLines(a, [0, 1, 2], [{ type: '20GP', count: 1 }], {
      fx: ctx.fx,
      currency: 'AED',
      vatCategory: 'zero',
    });
    expect(lines.map((l) => [l.label, l.costMinor])).toEqual([['Emergency Operations Surcharge', 55_088]]);
  });

  it('an official name without a port in brackets is the country; an email with no subject reads its body', () => {
    expect(advisoryPlaces(['State of Kuwait (all terminals)'])).toEqual({ ports: ['KW'], unplaced: [] });
    expect(
      isAdvisoryEmail({
        subject: null,
        body: 'Customer advisory: emergency surcharge',
        senderKind: 'carrier',
      }),
    ).toBe(true);
    expect(
      isAdvisoryEmail({ subject: 'Customer advisory: emergency surcharge', body: null, senderKind: null }),
    ).toBe(true);
  });
});

describe('review fixes (B264)', () => {
  it('a booking with no container lines yet is touched, its impact not known', () => {
    const r = matchAdvisory(
      advisory([item({})]),
      {
        quotes: [],
        shipments: [shipment({ departed: false, etd: '2026-11-04', originCode: 'AEJEA', containers: [] })],
        offers: [],
      },
      ctx,
    );
    expect(r.map((x) => [x.label, x.impactMinor])).toEqual([['KCS-10400', null]]);
    expect(unitsFor('per_20', [])).toBeNull();
  });

  it('a surcharge raised or lowered is named, never added as a new charge', () => {
    const a = advisory([item({ title: 'EOS reduced from USD 300 to USD 150', adjusts: true })]);
    const r = matchAdvisory(a, { quotes: [quote({})], shipments: [], offers: [] }, ctx);
    expect(r[0]!.impactMinor).toBeNull();
    expect(
      surchargeLines(a, [0], [{ type: '20GP', count: 2 }], {
        fx: ctx.fx,
        currency: 'AED',
        vatCategory: 'zero',
      }),
    ).toEqual([]);
  });

  it('a revision already carrying the surcharge is not touched by it again', () => {
    const revised = quote({ lineLabels: ['Ocean freight', 'Emergency Operations Surcharge from 1 Nov'] });
    expect(
      matchAdvisory(advisory([item({})]), { quotes: [revised], shipments: [], offers: [] }, ctx),
    ).toEqual([]);
  });

  it('the Upper Gulf is Kuwait and Iraq; the Red Sea its ports, not the Gulf side of Saudi Arabia', () => {
    expect(advisoryPlaces(['Upper Gulf'])).toEqual({ ports: ['KW', 'IQ'], unplaced: [] });
    expect(advisoryPlaces(['Red Sea ports']).ports).toContain('SAJED');
    expect(advisoryPlaces(['Red Sea ports']).ports).not.toContain('SA');
  });

  it('a date that is not one is shown as written', () => {
    const r = matchAdvisory(
      advisory([item({ effectiveDate: 'TBA' })]),
      { quotes: [quote({ validUntil: null })], shipments: [], offers: [] },
      ctx,
    );
    expect(r[0]!.reasons[0]).toBe("Emergency Operations Surcharge USD 150 per 20' from TBA");
  });
});
