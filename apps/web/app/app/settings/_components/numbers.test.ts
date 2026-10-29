import { describe, expect, it } from 'vitest';
import { numberOf, readNumbers } from './numbers';

describe('typed numbers in settings', () => {
  it.each([
    ['50000', 50_000],
    ['50,000', 50_000],
    ['1,250,000', 1_250_000],
    ['1,250.5', 1250.5],
    ['1,5', 1.5],
    ['0.5', 0.5],
    [' 72 ', 72],
    ['20 000', 20_000],
    ['', null],
    ['lots', null],
    ['1.2.3', null],
    ['5e3', null],
  ] as const)('%j → %j', (raw, n) => expect(numberOf(raw)).toBe(n));
});

describe('money fields', () => {
  it('stores what is typed in the minor units of the tenant currency', () => {
    const fields = { limit: 'money', days: 'number' } as const;
    expect(readNumbers({ limit: '5,000', days: '7' }, fields, 'AED').numbers).toEqual({
      limit: 500_000,
      days: 7,
    });
    // Kuwaiti dinar: three decimals.
    expect(readNumbers({ limit: '12.345', days: '7' }, fields, 'KWD').numbers).toEqual({
      limit: 12_345,
      days: 7,
    });
    expect(readNumbers({ limit: 'x', days: '' }, fields, 'AED').errors).toEqual({
      limit: 'Enter a number',
      days: 'Enter a number',
    });
  });
});
