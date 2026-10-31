import { describe, expect, it } from 'vitest';
import {
  durationText,
  rateBook,
  sentTotal,
  shadowRows,
  shadowSummary,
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
  marsa: { totalMinor: 1_189_000, currency: 'AED', fromMemory: true },
  quantity: { qty: 1, unit: 'per_40hc' },
  sent: {
    priceMinor: 325_000,
    currency: 'USD',
    unit: 'per_40hc',
    equipment: '40HC',
    sentAt: new Date('2026-10-09T09:15:00Z'),
  },
  draftMs: 12_000,
  ...over,
});

describe('rateBook', () => {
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
    expect(book[1]!.rows[0]).toEqual({
      kind: 'Sold',
      party: 'Horizon Foods',
      price: 'AED 4,560',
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
    ['mixed container sizes (no quantity to compare)', { quantity: { qty: 0, unit: 'per_40hc' as const } }, null],
    ['nothing sent', { sent: null }, null],
  ])('%s', (_, over, total) => {
    expect(sentTotal({ ...req(), ...over })).toBe(total);
  });
});

describe('shadowRows', () => {
  it('compares in the tenant currency: sent − Marsa', () => {
    const [row] = shadowRows([req()], fx, TZ);
    // USD 3,250 × 3.6725 = AED 11,935.63; Marsa AED 11,890 → +AED 45.63.
    expect(row).toEqual({
      date: '9 Oct',
      customer: 'Al Noor Trading',
      lane: 'Sea FCL Shanghai → Jebel Ali',
      sent: 'USD 3,250',
      marsa: 'AED 11,890 (memory)',
      difference: '+AED 45.63',
      differenceMinor: 4_563,
      theirTime: '3 h 15 min',
      marsaTime: '12 s',
    });
  });

  it('says why when Marsa did not price, and when nothing was sent', () => {
    const rows = shadowRows(
      [
        req({ messageId: 'a', outcome: 'no_rate', marsa: null }),
        req({ messageId: 'b', outcome: 'ask_customer', marsa: null, sent: null }),
      ],
      fx,
      TZ,
    );
    expect(rows.map((r) => [r.marsa, r.sent, r.difference, r.theirTime])).toEqual([
      ['No price in memory', 'USD 3,250', '-', '3 h 15 min'],
      ['Asks for details', 'Not found', '-', '-'],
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

describe('shadowSummary', () => {
  it('counts requests, lanes with and without memory, and the three biggest differences', () => {
    const requests = [
      req({ messageId: '1' }),
      req({ messageId: '2', marsa: { totalMinor: 1_100_000, currency: 'AED', fromMemory: true } }),
      req({
        messageId: '3',
        lane: { mode: 'air', originCode: 'AEDXB', destinationCode: 'GBLHR' },
        laneText: 'Air DXB → LHR',
        outcome: 'no_rate',
        marsa: null,
      }),
      req({
        messageId: '4',
        marsa: { totalMinor: 1_300_000, currency: 'AED', fromMemory: false },
        customer: 'Desert Rose',
      }),
      req({
        messageId: '5',
        marsa: { totalMinor: 1_193_563, currency: 'AED', fromMemory: false },
        customer: 'Same Co',
      }),
    ];
    const rows = shadowRows(requests, fx, TZ);
    const s = shadowSummary(requests, [obs()], rows);
    expect(s).toMatchObject({ requests: 5, priced: 4, lanesWithMemory: 1, lanesWithout: 1, sentFound: 5 });
    expect(s.biggest.map((b) => b.difference)).toEqual(['-AED 1,064.37', '+AED 935.63', '+AED 45.63']);
    expect(s.lines[0]).toBe('5 quote requests found; Marsa drafted a price for 4.');
    expect(s.lines[1]).toBe('1 lane has a price in memory; 1 lane has none yet.');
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
    const s = shadowSummary([req({ lane: null, outcome: 'ask_customer', marsa: null, sent: null })], [], []);
    expect(s).toMatchObject({ lanesWithMemory: 0, lanesWithout: 0, biggest: [] });
    expect(s.lines).toHaveLength(3);
  });

  it('the same price sent and drafted reads "Same"', () => {
    const [row] = shadowRows(
      [req({ sent: { ...req().sent!, priceMinor: 1_189_000, currency: 'AED', unit: 'per_shipment' } })],
      fx,
      TZ,
    );
    expect(row!.difference).toBe('Same');
  });
});
