import { describe, expect, it } from 'vitest';
import { LOCATION_GROUPS } from './locations';
import {
  dedupeMaterial,
  historyDirection,
  isReplyEmail,
  observeCandidate,
  sourceKindFor,
  threadRootOf,
  equipmentCode,
  importProgress,
  importProgressText,
  importsInProgress,
  isUsable,
  laneObservations,
  mayQueueFor,
  memoryBanner,
  memoryContextLines,
  normaliseObservation,
  observationPrice,
  observationRate,
  partnerPhrase,
  placeCode,
  pricingObservation,
  quoteNumberIn,
  rankObservations,
  reachesCrew,
  scoreObservations,
  type ExtractedObservation,
  type KeyObservation,
  type ObservationRow,
} from './rate-memory';

const f = <T>(value: T | null, confidence = 0.95, quote: string | null = null) => ({
  value,
  confidence,
  quote,
});

function extracted(over: Partial<ExtractedObservation> = {}): ExtractedObservation {
  return {
    kind: 'bought',
    mode: f('sea_fcl' as const),
    origin: f('Shanghai'),
    originLocode: null,
    destination: f('Jebel Ali'),
    destinationLocode: null,
    via: f<string>(null, 0),
    unit: f<'per_40hc'>(null, 0),
    equipment: f('40HC'),
    price: f(2840, 0.95, 'USD 2,840 per 40HC'),
    currency: f('USD'),
    minCharge: f<number>(null, 0),
    transitDays: f(18),
    validFrom: f<string>(null, 0),
    validTo: f('2026-10-31'),
    party: f('Sino Bridge Logistics'),
    surcharges: [],
    confidence: 0.92,
    ...over,
  };
}

function row(over: Partial<ObservationRow> = {}): ObservationRow {
  return {
    id: 'o1',
    kind: 'bought',
    mode: 'sea_fcl',
    originCode: 'CNSHA',
    originText: 'Shanghai',
    destinationCode: 'AEJEA',
    destinationText: 'Jebel Ali',
    viaCode: null,
    unit: 'per_40hc',
    equipment: '40HC',
    priceMinor: 284_000,
    currency: 'USD',
    surcharges: [],
    minChargeMinor: null,
    transitDays: 18,
    validFrom: null,
    validTo: '2026-10-31',
    organizationId: 'sino',
    organizationName: 'Sino Bridge',
    carrierName: null,
    observedAt: new Date('2026-10-12T08:00:00Z'),
    observedOn: '2026-10-12',
    sourceMessageId: 'm1',
    sourceSubject: 'RE: rates SHA-JEA',
    sourceKind: 'partner_reply',
    confidence: 0.92,
    status: 'observed',
    ...over,
  };
}

const query = {
  mode: 'sea_fcl' as const,
  originCode: 'CNSHA',
  destinationCode: 'AEJEA',
  readyDate: '2026-10-29',
  today: '2026-10-27',
  maxAgeDays: 60,
  accepted: 0.85,
  unit: 'per_40hc' as const,
};

describe('history never acts', () => {
  it.each([
    ['live', 'quote.price', true],
    [null, 'quote.price', true],
    ['history', 'quote.price', false],
    ['history', 'document.extract', false],
    ['upload', 'rates.request', false],
    ['upload', 'rates.observe', true],
    ['history', 'rates.observe', true],
  ] as const)('%s message may queue %s: %s', (source, job, allowed) => {
    expect(mayQueueFor(source, job)).toBe(allowed);
  });

  it('only live mail reaches the crew', () => {
    expect(reachesCrew('live')).toBe(true);
    expect(reachesCrew(undefined)).toBe(true);
    expect(reachesCrew('history')).toBe(false);
    expect(reachesCrew('upload')).toBe(false);
  });
});

describe('equipmentCode', () => {
  it.each([
    ['40HC', '40HC'],
    ["40'HC", '40HC'],
    ['40 hq', '40HC'],
    ['1x40HQ', '40HC'],
    ['20GP', '20GP'],
    ['20', '20GP'],
    ['40ft', '40GP'],
    ['20DV', '20GP'],
    ['reefer', null],
    [null, null],
  ])('%s → %s', (text, code) => expect(equipmentCode(text)).toBe(code));
});

describe('placeCode (location normalisation)', () => {
  it('uses the pricing locations first', () => {
    expect(placeCode('Jebel Ali', null, 'sea_fcl')).toBe('AEJEA');
    expect(placeCode('Dubai', null, 'air')).toBe('AEDXB');
    expect(placeCode('Frankfurt, Germany', null, 'air')).toBe('DEFRA');
  });
  it("accepts the model's code only when code's own candidates include it", () => {
    expect(placeCode('Khor Fakkan', 'AEKLF', 'sea_fcl')).toBe('AEKLF');
    // A real code that does not fit the words is not taken.
    expect(placeCode('Somewhere Inland', 'DEHAM', 'sea_fcl')).toBeNull();
    // A made-up code is never taken.
    expect(placeCode('Atlantis', 'XXATL', 'sea_fcl')).toBeNull();
  });
  it('keeps no code for unknown words or no words', () => {
    expect(placeCode('Warehouse 7', null, 'road')).toBeNull();
    expect(placeCode(null, 'AEJEA', 'sea_fcl')).toBeNull();
  });
});

describe('normaliseObservation', () => {
  it('keeps a partner FCL rate with its original currency and the container unit', () => {
    const r = normaliseObservation(extracted());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.observation).toMatchObject({
      mode: 'sea_fcl',
      originCode: 'CNSHA',
      destinationCode: 'AEJEA',
      unit: 'per_40hc',
      equipment: '40HC',
      priceMinor: 284_000,
      currency: 'USD',
      validTo: '2026-10-31',
      validFrom: null,
      transitDays: 18,
      partyName: 'Sino Bridge Logistics',
    });
    expect(r.observation.evidence.price).toEqual({ quote: 'USD 2,840 per 40HC', confidence: 0.95 });
    expect(r.observation.evidence.validFrom).toBeUndefined();
  });

  it('takes the lowest confidence of the fields pricing depends on', () => {
    const r = normaliseObservation(extracted({ currency: f('USD', 0.5), confidence: 0.9 }));
    expect(r.ok && r.observation.confidence).toBe(0.5);
  });

  it.each([
    ['no price', { price: f<number>(null, 0) }, 'no_price'],
    ['a zero price', { price: f(0) }, 'bad_price'],
    ['no currency', { currency: f<string>(null, 0) }, 'no_currency'],
    ['"dollars"', { currency: f('Dollars') }, 'no_currency'],
    ['no destination', { destination: f<string>(null, 0) }, 'no_lane'],
    ['no mode', { mode: f<'air'>(null, 0) }, 'no_mode'],
    ['FCL without a container size', { equipment: f<string>(null, 0) }, 'no_unit'],
    [
      'a reefer price (never a dry 40′ cost)',
      { equipment: f('40RF'), unit: f('per_40' as const) },
      'no_unit',
    ],
    ['an open top', { equipment: f("40' open top"), unit: f('per_40' as const) }, 'no_unit'],
    ['a flat rack', { equipment: f('20FR'), unit: f('per_20' as const) }, 'no_unit'],
    ['a 45′ high cube', { equipment: f('45HC'), unit: f('per_40hc' as const) }, 'no_unit'],
  ] as const)('refuses %s', (_, over, reason) => {
    const r = normaliseObservation(extracted(over as Partial<ExtractedObservation>));
    expect(r).toEqual({ ok: false, reason });
  });

  it('an FCL sold total stays a total: "2 × 40HC, total USD 4,900" is not USD 4,900 per container', () => {
    const r = normaliseObservation(
      extracted({
        kind: 'sold',
        unit: f('per_shipment' as const),
        price: f(4900, 0.95, 'Total USD 4,900 for 2 x 40HC'),
      }),
    );
    expect(r.ok && r.observation).toMatchObject({
      unit: 'per_shipment',
      equipment: '40HC',
      priceMinor: 490_000,
    });
    // A bought FCL rate is a price per container: a partner's total is not a rate to price with.
    const bought = normaliseObservation(extracted({ unit: f('per_shipment' as const) }));
    expect(bought.ok && bought.observation.unit).toBe('per_40hc');
  });

  it('air defaults to per kg; three-decimal currencies keep their exponent', () => {
    const r = normaliseObservation(
      extracted({
        mode: f('air' as const),
        origin: f('Dubai'),
        destination: f('Kuwait'),
        equipment: f<string>(null, 0),
        price: f(1.25),
        currency: f('KWD'),
      }),
    );
    expect(r.ok && r.observation).toMatchObject({ unit: 'per_kg', priceMinor: 1250, currency: 'KWD' });
  });

  it('never invents: a malformed date and a non-integer transit are dropped', () => {
    const r = normaliseObservation(extracted({ validTo: f('end of month'), transitDays: f(4.5) }));
    expect(r.ok && r.observation.validTo).toBeNull();
    expect(r.ok && r.observation.transitDays).toBeNull();
  });

  it('turns surcharges into the rate shape, dropping unknown bases', () => {
    const r = normaliseObservation(
      extracted({
        surcharges: [
          { name: 'BAF', amount: 120, currency: 'USD', basis: 'per_container' },
          { name: 'Fuel', amount: 12.5, currency: null, basis: 'percent_of_freight' },
          { name: 'Misc', amount: 10, currency: 'USD', basis: 'unknown' },
        ],
      }),
    );
    expect(r.ok && r.observation.surcharges).toEqual([
      { code: 'BAF', name: 'BAF', basis: 'per_container', amountMinor: 12_000, currency: 'USD' },
      {
        code: 'FUEL',
        name: 'Fuel',
        basis: 'percent_of_freight',
        amountMinor: 0,
        percent: 12.5,
        currency: 'USD',
      },
    ]);
  });
});

describe('dedupeMaterial', () => {
  const base = {
    tenantId: 't1',
    kind: 'bought' as const,
    mode: 'sea_fcl' as const,
    originCode: 'CNSHA',
    originText: 'Shanghai',
    destinationCode: 'AEJEA',
    destinationText: 'Jebel Ali',
    equipment: '40HC',
    unit: 'per_40hc' as const,
    priceMinor: 284_000,
    currency: 'USD',
    observedOn: '2026-10-12',
    sourceRef: '<abc@sino.example>',
  };
  it('is the same for the same email read twice', () => {
    expect(dedupeMaterial(base)).toBe(dedupeMaterial({ ...base, sourceRef: '<ABC@sino.example> ' }));
  });
  it.each([
    ['price', { priceMinor: 284_100 }],
    ['currency', { currency: 'EUR' }],
    ['equipment', { equipment: '20GP', unit: 'per_20' as const }],
    ['day', { observedOn: '2026-10-13' }],
    ['email', { sourceRef: '<other@sino.example>' }],
    ['kind', { kind: 'sold' as const }],
    ['tenant', { tenantId: 't2' }],
  ])('differs by %s', (_, over) => {
    expect(dedupeMaterial({ ...base, ...over })).not.toBe(dedupeMaterial(base));
  });
  it('falls back to the folded text when a place has no code', () => {
    const a = dedupeMaterial({ ...base, originCode: null, originText: 'Some Town,  ' });
    const b = dedupeMaterial({ ...base, originCode: null, originText: 'some town' });
    expect(a).toBe(b);
  });
});

describe('isUsable (age, validity, confidence, status)', () => {
  it.each([
    ['a fresh partner rate', {}, true],
    ['dismissed', { status: 'dismissed' as const }, false],
    ['confirmed', { status: 'confirmed' as const }, true],
    ['below accepted', { confidence: 0.84 }, false],
    ['exactly accepted', { confidence: 0.85 }, true],
    ['too old (61 days)', { observedOn: '2026-08-27' }, false],
    ['exactly 60 days', { observedOn: '2026-08-28' }, true],
    ['expired before the ready date', { validTo: '2026-10-28' }, false],
    ['valid to the ready date', { validTo: '2026-10-29' }, true],
    ['not valid yet', { validFrom: '2026-11-01' }, false],
    ['no validity known', { validTo: null }, true],
    ['another container size', { unit: 'per_20' as const, equipment: '20GP' }, false],
    ['another mode', { mode: 'air' as const }, false],
  ])('%s → %s', (_, over, usable) => {
    expect(isUsable(row(over), query)).toBe(usable);
  });
});

describe('laneObservations and the preference order', () => {
  it('prefers exact codes, then location groups', () => {
    const air = {
      ...query,
      mode: 'air' as const,
      unit: undefined,
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
    };
    const viaGroup = row({
      id: 'g',
      mode: 'air',
      unit: 'per_kg',
      equipment: null,
      originCode: 'AEDWC',
      destinationCode: 'DEFRA',
    });
    const exact = row({
      id: 'e',
      mode: 'air',
      unit: 'per_kg',
      equipment: null,
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
    });
    expect(laneObservations([viaGroup, exact], air, LOCATION_GROUPS).map((o) => o.id)).toEqual(['e']);
    expect(laneObservations([viaGroup], air, LOCATION_GROUPS).map((o) => o.id)).toEqual(['g']);
    expect(laneObservations([viaGroup], air, {}).map((o) => o.id)).toEqual([]);
  });

  it('ranks bought before sold, newest first, then the partner used most', () => {
    const rows = [
      row({
        id: 'sold-new',
        kind: 'sold',
        observedAt: new Date('2026-10-20T08:00:00Z'),
        observedOn: '2026-10-20',
      }),
      row({
        id: 'old',
        organizationId: 'a',
        observedAt: new Date('2026-10-01T08:00:00Z'),
        observedOn: '2026-10-01',
      }),
      row({ id: 'b1', organizationId: 'b', observedAt: new Date('2026-10-12T08:00:00Z') }),
      row({ id: 'c1', organizationId: 'c', observedAt: new Date('2026-10-12T08:00:00Z') }),
      row({
        id: 'c2',
        organizationId: 'c',
        observedAt: new Date('2026-10-02T08:00:00Z'),
        observedOn: '2026-10-02',
      }),
    ];
    expect(rankObservations(rows).map((o) => o.id)).toEqual(['c1', 'b1', 'c2', 'old', 'sold-new']);
  });

  it('prices only from a bought observation', () => {
    const sold = row({ id: 's', kind: 'sold' });
    expect(pricingObservation([sold])).toBeNull();
    expect(pricingObservation([sold, row({ id: 'b' })])?.id).toBe('b');
    // A price whose unit the mode cannot be charged by is not a rate: an air "all-in" total was for
    // another weight, an LCL price per kg is not per W/M.
    const air = (unit: ObservationRow['unit'], id: string) => row({ id, mode: 'air', unit, equipment: null });
    expect(pricingObservation([air('per_shipment', 'total'), air('per_kg', 'kg')])?.id).toBe('kg');
    const lcl = (unit: ObservationRow['unit'], id: string) =>
      row({ id, mode: 'sea_lcl', unit, equipment: null });
    expect(pricingObservation([lcl('per_kg', 'kg')])).toBeNull();
    expect(pricingObservation([lcl('per_wm', 'wm')])?.id).toBe('wm');
  });
});

describe('observationRate', () => {
  it('is one band from 0 in the original currency, valid until the memory is too old', () => {
    const rate = observationRate(row({ validTo: null }), 60);
    expect(rate).toMatchObject({
      id: 'o1',
      unit: 'per_40hc',
      breaks: [{ minQty: 0, priceMinor: 284_000 }],
      currency: 'USD',
      validFrom: '2026-10-12',
      validTo: '2026-12-11',
      carrierName: 'Sino Bridge',
      sheetName: 'Rate memory',
    });
  });
  it('keeps a stated validity', () => {
    expect(observationRate(row({ validFrom: '2026-10-10' }), 60)).toMatchObject({
      validFrom: '2026-10-10',
      validTo: '2026-10-31',
    });
  });
});

describe('in words', () => {
  it('prices per unit and sent quotes as totals', () => {
    expect(observationPrice(row())).toBe('USD 2,840/40HC');
    expect(observationPrice({ priceMinor: 410, currency: 'USD', unit: 'per_kg', equipment: null })).toBe(
      'USD 4.10/kg',
    );
    expect(
      observationPrice({ priceMinor: 581_600, currency: 'AED', unit: 'per_shipment', equipment: null }),
    ).toBe('AED 5,816');
  });

  it('finds a quote number in a subject', () => {
    expect(quoteNumberIn('Re: Q-1180 Air DXB → FRA')).toBe('Q-1180');
    expect(quoteNumberIn('Rates please')).toBeNull();
    expect(quoteNumberIn(null)).toBeNull();
  });

  it('writes the two context lines', () => {
    const sold = row({
      id: 's',
      kind: 'sold',
      organizationId: 'cust',
      organizationName: 'Al Noor',
      unit: 'per_shipment',
      equipment: null,
      priceMinor: 581_600,
      currency: 'AED',
      observedAt: new Date('2026-10-09T08:00:00Z'),
      observedOn: '2026-10-09',
      sourceSubject: 'Q-1180 Sea FCL Shanghai → Jebel Ali',
    });
    expect(memoryContextLines([row(), sold], 'cust')).toEqual([
      'Last quoted to this customer: AED 5,816 on 9 Oct (Q-1180)',
      'Last partner rate on this lane: Sino Bridge USD 2,840/40HC, emailed 12 Oct, valid to 31 Oct',
    ]);
    // Another customer's quote is not "this customer's".
    expect(memoryContextLines([sold], 'other')).toEqual([]);
  });

  it('writes the banner', () => {
    expect(memoryBanner(row())).toBe(
      'Price from rate memory: Sino Bridge, 12 Oct, valid to 31 Oct. Confirm it is still valid before sending',
    );
    expect(memoryBanner(row({ validTo: null, organizationName: null }))).toBe(
      'Price from rate memory: a partner, 12 Oct, no validity given. Confirm it is still valid before sending',
    );
  });
});

describe('scoreObservations', () => {
  const k = (over: Partial<KeyObservation> = {}): KeyObservation => ({
    kind: 'bought',
    mode: 'sea_fcl',
    originCode: 'CNSHA',
    destinationCode: 'AEJEA',
    equipment: '40HC',
    unit: 'per_40hc',
    priceMinor: 284_000,
    currency: 'USD',
    sourceMessageId: 'm1',
    sourceKind: 'partner_reply',
    ...over,
  });

  it('scores precision and recall per source kind, with misses and false positives', () => {
    const expected = [
      k(),
      k({ sourceMessageId: 'm2' }),
      k({ sourceKind: 'sent_quote_email', kind: 'sold', sourceMessageId: 'm3' }),
    ];
    const found = [
      k({ priceMinor: 284_500 }), // within 0.5%
      k({ sourceKind: 'sent_quote_email', kind: 'sold', sourceMessageId: 'm3' }),
      k({ sourceMessageId: 'm9' }), // not in the key
    ];
    const s = scoreObservations(expected, found);
    expect(s.overall).toEqual({ expected: 3, found: 3, matched: 2, precision: 2 / 3, recall: 2 / 3 });
    expect(s.bySourceKind).toEqual([
      { sourceKind: 'partner_reply', expected: 2, found: 2, matched: 1, precision: 0.5, recall: 0.5 },
      { sourceKind: 'sent_quote_email', expected: 1, found: 1, matched: 1, precision: 1, recall: 1 },
    ]);
    expect(s.misses.map((m) => m.sourceMessageId)).toEqual(['m2']);
    expect(s.falsePositives.map((m) => m.sourceMessageId)).toEqual(['m9']);
  });

  it('matches each expected item at most once', () => {
    const s = scoreObservations([k()], [k(), k()]);
    expect(s.overall.matched).toBe(1);
    expect(s.falsePositives).toHaveLength(1);
  });

  it('a price off by more than 0.5% is a miss', () => {
    expect(scoreObservations([k()], [k({ priceMinor: 290_000 })]).overall.matched).toBe(0);
  });
});

describe('historyDirection', () => {
  const own = { ownAddresses: new Set(['sales@kanzara.example']), ownDomains: new Set(['kanzara.example']) };
  it.each([
    ['a Sent folder', { folder: 'sent' as const, fromAddress: 'someone@else.example' }, 'outbound'],
    ['an Inbox, from outside', { folder: 'inbox' as const, fromAddress: 'rates@agent.example' }, 'inbound'],
    [
      "a colleague's forward in the Inbox (unwrapped to the customer)",
      { folder: 'inbox' as const, fromAddress: 'sales@kanzara.example', subject: 'FW: RFQ 2x40HC' },
      'inbound',
    ],
    [
      "their own quote in the Inbox (cc to themselves): sold, never a partner's cost",
      { folder: 'inbox' as const, fromAddress: 'sales@kanzara.example', subject: 'RE: RFQ 2x40HC' },
      'outbound',
    ],
    ['no folder, own address', { folder: null, fromAddress: 'Sales@Kanzara.example' }, 'outbound'],
    ['no folder, own domain', { folder: null, fromAddress: 'imran@kanzara.example' }, 'outbound'],
    ['no folder, a customer', { folder: null, fromAddress: 'buyer@customer.example' }, 'inbound'],
    ['no sender', { folder: null, fromAddress: null }, 'inbound'],
  ])('%s → %s', (_, input, direction) => {
    expect(historyDirection({ ...own, ...input })).toBe(direction);
  });
});

describe('threadRootOf', () => {
  it('takes the root of References, then In-Reply-To, then the own id', () => {
    expect(threadRootOf({ references: '<A@x> <B@x>', inReplyTo: '<B@x>', messageId: '<C@x>' })).toBe('<a@x>');
    expect(threadRootOf({ inReplyTo: '<B@x>', messageId: '<C@x>' })).toBe('<b@x>');
    expect(threadRootOf({ messageId: '<C@x>' })).toBe('<c@x>');
    expect(threadRootOf({ references: 'garbage' })).toBeNull();
  });
});

describe('observeCandidate', () => {
  const base = { classification: null, senderKind: 'unknown' as const, attachmentNames: [] as string[] };
  it.each([
    ['a sent quote with a price', { direction: 'outbound' as const, text: 'USD 3,250 per 40HC' }, true],
    [
      'a sent quote as a PDF',
      { direction: 'outbound' as const, text: 'attached', attachmentNames: ['Q-1184.pdf'] },
      true,
    ],
    [
      'a sent email without prices',
      { direction: 'outbound' as const, text: 'Please send the dimensions' },
      false,
    ],
    [
      'a partner rate',
      { direction: 'inbound' as const, senderKind: 'partner' as const, text: '2,840 USD' },
      true,
    ],
    [
      'a carrier sheet',
      {
        direction: 'inbound' as const,
        senderKind: 'carrier' as const,
        text: 'see file',
        attachmentNames: ['rates.xlsx'],
      },
      true,
    ],
    [
      'a customer echoing our price',
      { direction: 'inbound' as const, senderKind: 'customer' as const, text: 'USD 3,250 is fine' },
      false,
    ],
    [
      'an unknown quote request',
      { direction: 'inbound' as const, classification: 'quote_request', text: 'budget USD 2,000' },
      false,
    ],
    [
      'an unknown rate reply',
      { direction: 'inbound' as const, classification: 'rate_reply', text: 'USD 38 per W/M' },
      true,
    ],
    [
      'an unsorted email with an amount',
      { direction: 'inbound' as const, classification: 'other', text: '$ 450 per box' },
      true,
    ],
    ['Arabic amounts', { direction: 'outbound' as const, text: '١٢ درهم للكيلو' }, true],
    [
      'an unknown "customer query" with a rate',
      { direction: 'inbound' as const, classification: 'customer_query', text: 'USD 2,840 per 40HC' },
      true,
    ],
    [
      'a supplier invoice',
      { direction: 'inbound' as const, classification: 'supplier_invoice', text: 'Amount due AED 1,250' },
      false,
    ],
    [
      'an unknown "we will revert"',
      { direction: 'inbound' as const, classification: 'rate_reply', text: 'we will revert' },
      false,
    ],
  ])('%s → %s', (_, over, expected) => {
    expect(observeCandidate({ ...base, ...over })).toBe(expected);
  });
});

describe('sourceKindFor', () => {
  it.each([
    [
      { kind: 'sold' as const, foundIn: 'body' as const, attachmentIsSheet: false, isReply: true },
      'sent_quote_email',
    ],
    [
      { kind: 'sold' as const, foundIn: 'attachment' as const, attachmentIsSheet: false, isReply: false },
      'sent_quote_attachment',
    ],
    [
      { kind: 'bought' as const, foundIn: 'attachment' as const, attachmentIsSheet: true, isReply: true },
      'rate_sheet_attachment',
    ],
    [
      { kind: 'bought' as const, foundIn: 'body' as const, attachmentIsSheet: false, isReply: true },
      'partner_reply',
    ],
    [
      { kind: 'bought' as const, foundIn: 'body' as const, attachmentIsSheet: false, isReply: false },
      'carrier_offer',
    ],
  ])('%o → %s', (input, kind) => expect(sourceKindFor(input)).toBe(kind));

  it('knows a reply', () => {
    expect(isReplyEmail('RE: rates', null)).toBe(true);
    expect(isReplyEmail('Weekly LCL', '<a@b>')).toBe(true);
    expect(isReplyEmail('Fwd: rates', null)).toBe(false);
    expect(isReplyEmail('Weekly LCL', null)).toBe(false);
  });
});

describe('branches worth pinning', () => {
  it('reads 45ft and road units, via ports and minimums', () => {
    expect(equipmentCode('45HC')).toBe('45HC');
    const road = normaliseObservation(
      extracted({
        mode: f('road' as const),
        origin: f('Jebel Ali'),
        destination: f('Riyadh'),
        equipment: f<string>(null, 0),
        unit: f('per_shipment' as const),
        price: f(4800),
        currency: f('AED'),
      }),
    );
    expect(road.ok && road.observation).toMatchObject({ unit: 'per_shipment', priceMinor: 480_000 });
    // Road without a unit has no unit to assume.
    expect(
      normaliseObservation(
        extracted({
          mode: f('road' as const),
          origin: f('Jebel Ali'),
          destination: f('Riyadh'),
          equipment: f<string>(null, 0),
        }),
      ),
    ).toEqual({ ok: false, reason: 'no_unit' });
    const lcl = normaliseObservation(
      extracted({
        mode: f('sea_lcl' as const),
        origin: f('Jebel Ali'),
        destination: f('Dammam'),
        equipment: f<string>(null, 0),
        price: f(38),
        minCharge: f(38),
        via: f('Khor Fakkan'),
        party: f('  '),
      }),
    );
    expect(lcl.ok && lcl.observation).toMatchObject({
      unit: 'per_wm',
      minChargeMinor: 3_800,
      viaCode: 'AEKLF',
      partyName: null,
    });
    // A container price with a per-kg unit is not an FCL rate.
    expect(normaliseObservation(extracted({ equipment: f('reefer'), unit: f('per_kg' as const) }))).toEqual({
      ok: false,
      reason: 'no_unit',
    });
    expect(normaliseObservation(extracted({ origin: f('   ') }))).toEqual({ ok: false, reason: 'no_lane' });
  });

  it("checks the model's code against air and road candidates too", () => {
    expect(placeCode('Almaty', 'KZALA', 'air')).toBe('KZALA');
    expect(placeCode('Somewhere', 'KZALA', 'road')).toBeNull();
  });

  it('dedupe material falls back to the unit without equipment', () => {
    const a = dedupeMaterial({
      tenantId: 't',
      kind: 'bought',
      mode: 'air',
      originCode: 'AEDXB',
      originText: 'Dubai',
      destinationCode: 'DEFRA',
      destinationText: 'Frankfurt',
      equipment: null,
      unit: 'per_kg',
      priceMinor: 210,
      currency: 'EUR',
      observedOn: '2026-10-12',
      sourceRef: 'x',
    });
    expect(a).toContain('|per_kg|');
  });

  it('ranks ties by id, partners without an organization last', () => {
    const at = new Date('2026-10-12T08:00:00Z');
    const rows = [
      row({ id: 'b', organizationId: null, observedAt: at }),
      row({ id: 'a', organizationId: null, observedAt: at }),
    ];
    expect(rankObservations(rows).map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('a rate from an observation without codes or a via port', () => {
    const rate = observationRate(row({ originCode: null, destinationCode: null, viaCode: 'AEKLF' }), 60);
    expect(rate).toMatchObject({ originCode: '', destinationCode: '', service: 'transshipment' });
  });

  it('context lines without a customer, a quote number or a partner name', () => {
    const sold = row({
      kind: 'sold',
      organizationId: 'cust',
      unit: 'per_shipment',
      equipment: null,
      sourceSubject: null,
    });
    expect(memoryContextLines([sold], null)).toEqual([]);
    expect(memoryContextLines([sold], 'cust')[0]).toBe('Last quoted to this customer: USD 2,840 on 12 Oct');
    expect(partnerPhrase(row({ organizationName: null, carrierName: null, validTo: null }))).toBe(
      'USD 2,840/40HC, emailed 12 Oct, no validity given',
    );
  });

  it('scores empty sets as perfect, and compares by unit when there is no container', () => {
    expect(scoreObservations([], []).overall).toMatchObject({ precision: 1, recall: 1 });
    const air: KeyObservation = {
      kind: 'bought',
      mode: 'air',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      equipment: null,
      unit: 'per_kg',
      priceMinor: 210,
      currency: 'EUR',
      sourceMessageId: 'm',
      sourceKind: 'partner_reply',
    };
    expect(scoreObservations([air], [air]).overall.matched).toBe(1);
  });

  it('direction and replies with odd input', () => {
    expect(
      historyDirection({
        folder: null,
        fromAddress: 'nodomain',
        ownAddresses: new Set(),
        ownDomains: new Set(),
      }),
    ).toBe('inbound');
    expect(isReplyEmail(null, '  ')).toBe(false);
  });
});

describe('importProgress (the import is done when every email is read for prices)', () => {
  const now = new Date('2026-11-01T19:00:00Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const base = {
    status: 'done' as const,
    messagesStored: 139,
    pending: 0,
    finishedAt: ago(5),
    lastReadAt: ago(1),
  };
  it.each([
    [
      'still reading the export',
      { status: 'running' as const, finishedAt: null, updatedAt: ago(3) },
      'reading_emails',
      'Reading emails',
    ],
    [
      'the reading job gave up: nothing moved for 30 minutes',
      { status: 'running' as const, finishedAt: null, updatedAt: ago(31) },
      'failed',
      'Stopped',
    ],
    ['prices still being read', { pending: 61 }, 'reading_prices', 'Reading prices · 78 of 139'],
    ['every email read', {}, 'done', 'Done'],
    ['an empty export', { messagesStored: 0, lastReadAt: null }, 'done', 'Done'],
    ['the import itself failed', { status: 'failed' as const, pending: 10 }, 'failed', 'Stopped'],
    [
      'no email read for 15 minutes',
      { pending: 3, lastReadAt: ago(16), finishedAt: ago(20) },
      'stalled',
      'Stopped · 136 of 139 read',
    ],
    [
      'just finished storing, nothing read yet',
      { pending: 139, lastReadAt: null, finishedAt: ago(2) },
      'reading_prices',
      'Reading prices · 0 of 139',
    ],
    [
      'nothing read since storing finished 20 minutes ago',
      { pending: 139, lastReadAt: null, finishedAt: ago(20) },
      'stalled',
      'Stopped · 0 of 139 read',
    ],
  ] as const)('%s', (_name, over, state, text) => {
    const progress = importProgress({ ...base, ...over }, now);
    expect(progress.state).toBe(state);
    expect(importProgressText(progress)).toBe(text);
  });

  it('never counts more read than stored (an email of an earlier import read again)', () => {
    const progress = importProgress({ ...base, messagesStored: 10, pending: 12 }, now);
    expect(progress).toMatchObject({ state: 'reading_prices', read: 0, total: 10 });
  });

  it('tells whether any import is still working', () => {
    expect(importsInProgress([{ ...base }, { ...base, pending: 2 }], now)).toBe(true);
    expect(importsInProgress([{ ...base }, { ...base, status: 'failed' as const }], now)).toBe(false);
    expect(importsInProgress([], now)).toBe(false);
  });
});
