import { describe, expect, it } from 'vitest';
import { itemsOf } from './advisories';

// The AI's reading of an advisory as code's items (B264), shaped like a real carrier's PDF: a table of
// one surcharge by container type, each row its own item.

const f = <T>(value: T | null, quote: string | null = null) => ({
  value,
  confidence: value === null ? 0 : 1,
  source: { quote, page: null },
});
const row = (
  description: string,
  amount: number,
  cargoTypes: Array<'dg' | 'reefer' | 'oog' | 'general'> = [],
) => ({
  change: 'surcharge' as const,
  description: f(description, description),
  amount: f(amount, `USD ${amount.toLocaleString('en-US')}`),
  currency: f('USD', 'USD'),
  basis: f('per_container' as const, null),
  ports: ['Kingdom of Saudi Arabia (Dammam, Jubail)', 'United Arab Emirates'],
  cargoTypes,
  effectiveDate: f(null),
});
const extraction = (items: ReturnType<typeof row>[]) => ({
  isAdvisory: true,
  carrier: f('Ocean carrier'),
  title: f('Emergency Surcharge'),
  advisoryDate: f('2026-03-06'),
  effectiveDate: f('2026-03-04'),
  items,
  confidence: 0.9,
});

describe('an advisory table by container type (B264)', () => {
  it('each row gets its size as the basis; a Dry row is for general cargo only', () => {
    const items = itemsOf(
      extraction([
        row("EMS 20' Dry", 1200),
        row("EMS 40' and 45’ Dry/HC", 2400),
        row('EMS 20’ Refrigerated / Hazardous', 2200, ['reefer', 'dg']),
        row('EMS per container', 500),
      ]),
    );
    expect(items.map((i) => [i.basis, i.cargo, i.amountMinor])).toEqual([
      ['per_20', ['general'], 120_000],
      ['per_40', ['general'], 240_000],
      ['per_20', ['reefer', 'dg'], 220_000],
      ['per_container', [], 50_000],
    ]);
    expect(items[0]!.ports).toEqual(['SADMM', 'SAJUB', 'AE']);
    expect(items[0]!.source).toBe('USD 1,200');
  });

  it('an amount without a currency is not an amount', () => {
    const r = row("EMS 20' Dry", 1200);
    const [item] = itemsOf(extraction([{ ...r, currency: f(null) }]));
    expect(item).toMatchObject({ amountMinor: null, currency: null });
  });
});
