import { describe, expect, it } from 'vitest';
import type { NormalisedObservation } from '../rate-memory';
import {
  serviceFromSource,
  truckTypeIn,
  checkedAiRow,
  laneBackedBySource,
  MAX_EMAILED_RATES,
  numbersIn,
  priceBackedBySource,
  ratesFromObservations,
} from './emailed-sheet';

const obs = (over: Partial<NormalisedObservation> = {}): NormalisedObservation => ({
  kind: 'bought',
  mode: 'air',
  originCode: 'AEDXB',
  originText: 'Dubai',
  destinationCode: 'DEFRA',
  destinationText: 'Frankfurt',
  viaCode: null,
  unit: 'per_kg',
  equipment: null,
  priceMinor: 420,
  currency: 'USD',
  minChargeMinor: 9000,
  transitDays: 2,
  validFrom: null,
  validTo: '2026-12-31',
  partyName: 'Gulfline Air Cargo',
  surcharges: [],
  confidence: 0.95,
  evidence: { price: { quote: 'USD 4.20/kg', confidence: 0.95 } },
  ...over,
});
const opts = { today: '2026-11-14', maxAgeDays: 30, accepted: 0.85 };

describe('ratesFromObservations (B281)', () => {
  it('turns bought prices into rate rows, one sheet per mode, keeping each row’s currency', () => {
    const r = ratesFromObservations(
      [
        obs(),
        obs({ destinationCode: 'NLAMS', priceMinor: 395 }),
        obs({
          mode: 'sea_fcl',
          unit: 'per_40hc',
          originCode: 'AEJEA',
          destinationCode: 'INNSA',
          priceMinor: 65000,
          viaCode: 'OMSLL',
          currency: 'AED',
          validTo: null,
          minChargeMinor: null,
        }),
      ],
      opts,
    );
    expect(r.skipped).toEqual({});
    expect(
      r.sheets.map((s) => [s.mode, s.currency, s.lanes, s.rates.length, s.validFrom, s.validTo]),
    ).toEqual([
      ['air', 'USD', 2, 2, '2026-11-14', '2026-12-31'],
      ['sea_fcl', 'AED', 1, 1, '2026-11-14', '2026-12-14'],
    ]);
    expect(r.sheets[0]!.rates[0]).toEqual({
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      viaCode: null,
      carrierName: 'Gulfline Air Cargo',
      service: 'direct',
      routing: null,
      transitDays: 2,
      unit: 'per_kg',
      breaks: [{ minQty: 0, priceMinor: 420 }],
      minChargeMinor: 9000,
      currency: 'USD',
      surcharges: [],
      validFrom: '2026-11-14',
      validTo: '2026-12-31',
    });
    expect(r.sheets[1]!.rates[0]!.service).toBe('transshipment');
  });

  it('skips sold prices, low confidence, unknown lanes and expired rows, and counts each', () => {
    const r = ratesFromObservations(
      [
        obs({ kind: 'sold' }),
        obs({ confidence: 0.84 }),
        obs({ originCode: null }),
        obs({ destinationCode: 'AEDXB' }),
        obs({ validTo: '2026-11-13' }),
        obs({ validFrom: '2026-12-01', validTo: '2026-11-20' }),
      ],
      opts,
    );
    expect(r.sheets).toEqual([]);
    expect(r.skipped).toEqual({ sold: 1, low_confidence: 1, no_lane: 2, expired: 2 });
    // A validity starting later is kept as written.
    expect(ratesFromObservations([obs({ validFrom: '2026-12-01' })], opts).sheets[0]!.validFrom).toBe(
      '2026-12-01',
    );
  });

  it('a sheet valid from a past date keeps that date', () => {
    expect(
      ratesFromObservations([obs({ validFrom: '2026-11-01' })], opts).sheets[0]!.rates[0]!.validFrom,
    ).toBe('2026-11-01');
  });

  it('the majority currency names the sheet; a tie goes by name', () => {
    const tie = ratesFromObservations(
      [obs({ currency: 'USD' }), obs({ currency: 'EUR', destinationCode: 'NLAMS' })],
      opts,
    );
    expect(tie.sheets[0]!.currency).toBe('EUR');
  });

  it('caps a huge sheet and says how many were left out', () => {
    const many = Array.from({ length: MAX_EMAILED_RATES + 3 }, (_, i) => obs({ priceMinor: 100 + i }));
    const r = ratesFromObservations(many, opts);
    expect(r.sheets[0]!.rates).toHaveLength(MAX_EMAILED_RATES);
    expect(r.truncated).toBe(3);
  });

  it('nothing at all', () => {
    expect(ratesFromObservations([], opts)).toEqual({ sheets: [], skipped: {}, truncated: 0 });
  });
});

describe('numbersIn', () => {
  it.each([
    ['USD 4.20/kg', [4.2]],
    ['2,840.00 per 40HC', [2840, 40]],
    ['EUR 1.250,50', [1250.5]],
    ['AED 1,250', [1250]],
    ['45 kg+ 3.95', [45, 3.95]],
    // Columns side by side stay separate numbers.
    ['DXB FRA 45 4.20', [45, 4.2]],
    ['no number', []],
  ])('%s', (text, want) => {
    expect(numbersIn(text)).toEqual(want);
  });
});

describe('priceBackedBySource (B281)', () => {
  const sheet = 'Origin Destination  Rate\nDXB   FRA   USD 4.20 / kg\nJEA NSA 2,840.00 per 40HC';
  it.each([
    ['the quote is in the sheet and carries the price', 420, 'USD 4.20 / kg', true],
    ['whitespace and case differ', 420, 'usd  4.20 /  KG', true],
    ['a thousands separator', 284000, '2,840.00 per 40HC', true],
    ['the number differs from the quote', 430, 'USD 4.20 / kg', false],
    ['the quote is not in the sheet', 420, 'USD 4.20 per kg', false],
    ['no quote', 420, null, false],
  ])('%s', (_name, priceMinor, quote, want) => {
    expect(
      priceBackedBySource(
        { priceMinor, currency: 'USD', evidence: { price: { quote, confidence: 0.9 } } },
        sheet,
      ),
    ).toBe(want);
  });
});

describe('laneBackedBySource and checkedAiRow (B282 review)', () => {
  const sheet = 'Origin Destination Rate\nDubai (DXB) Frankfurt (FRA) USD 4.20 / kg';
  const ev = (origin: string | null, destination: string | null) => ({
    evidence: {
      origin: { quote: origin, confidence: 0.9 },
      destination: { quote: destination, confidence: 0.9 },
    },
  });
  it.each([
    ['both quotes in the sheet', ev('Dubai (DXB)', 'Frankfurt (FRA)'), true],
    ['the destination is not in the sheet', ev('Dubai (DXB)', 'Munich'), false],
    ['no origin quote', ev(null, 'Frankfurt (FRA)'), false],
  ])('%s', (_n, o, want) => {
    expect(laneBackedBySource(o, sheet)).toBe(want);
  });
  it('drops what has no checked evidence', () => {
    const o = obs({
      minChargeMinor: 9000,
      surcharges: [{ code: 'FSC', name: 'Fuel', basis: 'per_kg', amountMinor: 120, currency: 'USD' }],
    });
    expect(checkedAiRow(o)).toMatchObject({ minChargeMinor: null, surcharges: [], priceMinor: 420 });
  });
});

describe('truck types and default validity (B282)', () => {
  it.each([
    ['Jebel Ali\tSalalah\t40ft flatbed\tAED 5,200\t3', '40ft flatbed'],
    ['Jebel Ali Salalah 40ft curtain-sider AED 5,600', '40ft curtain-sider'],
    ['Dubai Muscat 3-tonne pickup AED 1,100', '3-tonne pickup'],
    ['JEA DMM reefer truck AED 4,900', 'reefer truck'],
    ['Low bed 40 ft trailer', 'Low bed'],
    ['Jebel Ali Riyadh AED 4,800', null],
  ])('%s', (line, want) => {
    expect(truckTypeIn(line)).toBe(want);
  });

  it('reads the truck from the line of the price it quotes, never another row', () => {
    const sheet =
      'Origin\tDestination\tTruck\tRate\nJebel Ali\tSalalah\t40ft flatbed\tAED 5,200\nJebel Ali\tSalalah\t40ft curtain-sider\tAED 5,600';
    const ev = (quote: string) => ({ evidence: { price: { quote, confidence: 0.9 } } });
    expect(serviceFromSource(ev('AED 5,600'), sheet)).toBe('40ft curtain-sider');
    expect(serviceFromSource(ev('AED 5,200'), sheet)).toBe('40ft flatbed');
    expect(serviceFromSource(ev('AED 9,999'), sheet)).toBeNull();
  });

  it('a row with a service keeps it; a sheet with no end date says so', () => {
    const road = (price: number, service: string | null, validTo: string | null) => ({
      ...obs({
        mode: 'road',
        unit: 'per_shipment',
        priceMinor: price,
        validTo,
        destinationCode: 'OMSLL',
        originCode: 'AEJEA',
      }),
      service,
    });
    const r = ratesFromObservations(
      [road(520000, '40ft flatbed', null), road(560000, '40ft curtain-sider', null)],
      opts,
    );
    expect(r.sheets[0]!.rates.map((x) => x.service)).toEqual(['40ft flatbed', '40ft curtain-sider']);
    expect(r.sheets[0]!.validToDefaulted).toBe(true);
    expect(ratesFromObservations([obs()], opts).sheets[0]!.validToDefaulted).toBe(false);
  });
});
