import { describe, expect, it } from 'vitest';
import {
  impactHeadline,
  matchAdvisory,
  sameCarrier,
  unitsFor,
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

describe('carrier names (B263)', () => {
  it.each([
    ['Meridian Container Line', 'meridian container line', true],
    ['Meridian Container Line LLC', 'Meridian Container Line', true],
    ['Meridian Container Line', 'Saltmarsh Shipping', false],
    [null, 'Meridian', false],
  ])('%j vs %j', (a, b, same) => {
    expect(sameCarrier(a, b)).toBe(same);
  });
});

describe('units by basis (B263)', () => {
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

describe('who an advisory affects (B263)', () => {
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
        shipments: [shipment({ departed: false, etd: '2026-11-05' })],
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
