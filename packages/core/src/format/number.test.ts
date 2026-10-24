import { describe, expect, it } from 'vitest';
import { formatNumber, formatPercent } from './number';

describe('formatNumber', () => {
  it.each([
    [0, '0'],
    [7, '7'],
    [571, '571'],
    [3412, '3,412'],
    [18040, '18,040'],
    [-1240, '-1,240'],
    [1234567890, '1,234,567,890'],
  ])('formats %s as %s', (value, expected) => {
    expect(formatNumber(value)).toBe(expected);
  });

  it('keeps the requested number of decimals', () => {
    expect(formatNumber(99.1, { decimals: 1 })).toBe('99.1');
    expect(formatNumber(18040, { decimals: 3 })).toBe('18,040.000');
    expect(formatNumber(2.875, { decimals: 2 })).toBe('2.88');
  });

  it('rounds in decimal, not binary floating point', () => {
    expect(formatNumber(1.005, { decimals: 2 })).toBe('1.01');
    expect(formatNumber(0.5)).toBe('1');
    expect(formatNumber(-0.4)).toBe('0');
  });

  it('refuses numbers too large for fixed notation', () => {
    expect(() => formatNumber(1e21)).toThrow(RangeError);
  });

  it('rejects non-finite values', () => {
    expect(() => formatNumber(Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });
});

describe('formatPercent', () => {
  it.each([
    [0.86, '86%'],
    [0.14, '14%'],
    [0.991, '99%'],
    [1, '100%'],
    [0, '0%'],
  ])('formats ratio %s as %s', (ratio, expected) => {
    expect(formatPercent(ratio)).toBe(expected);
  });

  it('supports precision when it matters', () => {
    expect(formatPercent(0.991, { decimals: 1 })).toBe('99.1%');
    expect(formatPercent(0.159, { decimals: 1 })).toBe('15.9%');
  });
});
