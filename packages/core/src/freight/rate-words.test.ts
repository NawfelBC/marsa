import { describe, expect, it } from 'vitest';
import { locodesNamed, rateInWords, type RateForWords } from './rate-words';

const rate = (over: Partial<RateForWords> = {}): RateForWords => ({
  unit: 'per_40hc',
  breaks: [{ minQty: 0, priceMinor: 145_000 }],
  minChargeMinor: null,
  currency: 'USD',
  surcharges: [],
  ...over,
});

describe('a rate in words (Settings › Rate sheets › one sheet)', () => {
  it.each([
    ['per_40hc', 'USD 1,450.00/40HC'],
    ['per_20', 'USD 1,450.00/20GP'],
    ['per_40', 'USD 1,450.00/40GP'],
    ['per_cbm', 'USD 1,450.00/cbm'],
    ['per_wm', 'USD 1,450.00/W/M'],
    ['per_shipment', 'USD 1,450.00'],
  ] as const)('%s → %s', (unit, price) => {
    expect(rateInWords(rate({ unit })).price).toBe(price);
  });

  it('weight breaks: the first band is the price, every band listed; a band at 0 is not sold', () => {
    const words = rateInWords(
      rate({
        unit: 'per_kg',
        breaks: [
          { minQty: 100, priceMinor: 350 },
          { minQty: 0, priceMinor: 410 },
          { minQty: 45, priceMinor: 380 },
          { minQty: 1000, priceMinor: 0 },
          { minQty: 300, priceMinor: 320 },
        ],
        minChargeMinor: 7_500,
      }),
    );
    expect(words).toMatchObject({
      price: 'USD 4.10/kg',
      breaks: 'Normal 4.10 · +45 kg 3.80 · +100 kg 3.50 · +300 kg 3.20',
      minimum: 'Min USD 75.00',
    });
  });

  it('a sheet with no normal band starts at its first break', () => {
    expect(
      rateInWords(
        rate({
          unit: 'per_kg',
          breaks: [
            { minQty: 45, priceMinor: 380 },
            { minQty: 1000, priceMinor: 290 },
          ],
        }),
      ).breaks,
    ).toBe('+45 kg 3.80 · +1,000 kg 2.90');
  });

  it('one band has no break list, and no price at all says so', () => {
    expect(rateInWords(rate()).breaks).toBeNull();
    expect(rateInWords(rate()).minimum).toBeNull();
    expect(rateInWords(rate({ breaks: [{ minQty: 0, priceMinor: 0 }] })).price).toBe('No price');
    expect(rateInWords(rate({ breaks: [] })).price).toBe('No price');
  });

  it('surcharges by basis, a percentage of the freight as a percentage', () => {
    expect(
      rateInWords(
        rate({
          surcharges: [
            { code: 'BAF', name: 'Bunker', basis: 'per_container', amountMinor: 12_000, currency: 'USD' },
            {
              code: 'FSC',
              name: 'Fuel',
              basis: 'percent_of_freight',
              amountMinor: 0,
              percent: 12.5,
              currency: 'USD',
            },
            { code: 'SSC', name: 'Security', basis: 'per_kg', amountMinor: 15, currency: 'USD' },
            { code: 'DOC', name: 'Documents', basis: 'per_shipment', amountMinor: 5_000, currency: 'AED' },
          ],
        }),
      ).surcharges,
    ).toBe('BAF USD 120.00/container · FSC 12.5% of freight · SSC USD 0.15/kg · DOC AED 50.00');
    expect(rateInWords(rate()).surcharges).toBeNull();
  });
});

describe('places by name, for searching rates stored as codes', () => {
  it('finds a place by its name or an alias, whatever the case', () => {
    expect(locodesNamed('rotterdam')).toContain('NLRTM');
    expect(locodesNamed('Jebel')).toContain('AEJEA');
    expect(locodesNamed('jabal ali')).toContain('AEJEA');
  });

  it('two letters or fewer match nothing (they would match half the table)', () => {
    expect(locodesNamed('ro')).toEqual([]);
    expect(locodesNamed('  ')).toEqual([]);
  });
});
