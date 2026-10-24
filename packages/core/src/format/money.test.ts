import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { currencyExponent, formatAmount, formatMoney, parseMoneyToMinor } from './money';

describe('formatMoney', () => {
  it.each([
    [581600, 'AED', 'AED 5,816'],
    [547850, 'AED', 'AED 5,478.50'],
    [669180, 'AED', 'AED 6,691.80'],
    [100, 'AED', 'AED 1'],
    [5, 'AED', 'AED 0.05'],
    [0, 'AED', 'AED 0'],
    [-50000, 'AED', '-AED 500'],
    [-547850, 'AED', '-AED 5,478.50'],
    [1234567, 'KWD', 'KWD 1,234.567'],
    [1000000, 'KWD', 'KWD 1,000'],
    [1500, 'JPY', 'JPY 1,500'],
    [123456789012345678n, 'AED', 'AED 1,234,567,890,123,456.78'],
  ] as const)('formats %s %s as %s', (minor, currency, expected) => {
    expect(formatMoney(minor, currency)).toBe(expected);
  });

  it.each([
    [124000, 'USD', 'USD 1,240.00'],
    [483000, 'AED', 'AED 4,830.00'],
    [1000000, 'KWD', 'KWD 1,000.000'],
    [1500, 'JPY', 'JPY 1,500'],
  ] as const)('always shows decimals when asked: %s %s', (minor, currency, expected) => {
    expect(formatMoney(minor, currency, { decimals: 'always' })).toBe(expected);
  });

  it('rejects non-integer minor units', () => {
    expect(() => formatMoney(10.5, 'AED')).toThrow(TypeError);
    expect(() => formatMoney(Number.NaN, 'AED')).toThrow(TypeError);
  });

  it('rejects malformed currency codes', () => {
    expect(() => formatMoney(100, 'aed')).toThrow(TypeError);
    expect(() => formatMoney(100, 'DIRHAM')).toThrow(TypeError);
  });
});

describe('formatAmount', () => {
  it('formats the number only, for columns with the currency in the header', () => {
    expect(formatAmount(441600, 'AED')).toBe('4,416');
    expect(formatAmount(240000, 'AED', { decimals: 'always' })).toBe('2,400.00');
  });
});

describe('currencyExponent', () => {
  it.each([
    ['AED', 2],
    ['USD', 2],
    ['KWD', 3],
    ['BHD', 3],
    ['OMR', 3],
    ['JPY', 0],
  ])('%s has %i decimals', (currency, exponent) => {
    expect(currencyExponent(currency)).toBe(exponent);
  });
});

describe('parseMoneyToMinor', () => {
  it.each([
    ['AED 5,816', 'AED', 581600],
    ['5,478.50', 'AED', 547850],
    ['AED 0.05', 'AED', 5],
    ['-AED 500', 'AED', -50000],
    ['USD 1,240.00', 'USD', 124000],
    ['KWD 1,234.567', 'KWD', 1234567],
  ])('parses %s', (text, currency, expected) => {
    expect(parseMoneyToMinor(text, currency)).toBe(expected);
  });

  it.each([
    ['', 'AED'],
    ['abc', 'AED'],
    ['USD 10', 'AED'],
    ['1.234', 'AED'],
    ['- AED -5', 'AED'],
  ])('returns null for %s (%s)', (text, currency) => {
    expect(parseMoneyToMinor(text, currency)).toBeNull();
  });

  it('never returns negative zero', () => {
    expect(Object.is(parseMoneyToMinor('-AED 0', 'AED'), 0)).toBe(true);
  });

  it('round-trips through formatMoney for any safe integer amount', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1e13, max: 1e13 }),
        fc.constantFrom('AED', 'USD', 'KWD', 'JPY'),
        fc.constantFrom('auto' as const, 'always' as const),
        (minor, currency, decimals) =>
          parseMoneyToMinor(formatMoney(minor, currency, { decimals }), currency) === minor,
      ),
    );
  });
});
