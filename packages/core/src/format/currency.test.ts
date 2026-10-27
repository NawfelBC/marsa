import { describe, expect, it } from 'vitest';
import { normalizeCurrency } from './currency';
import { currencyExponent } from './money';

describe('normalizeCurrency (B111)', () => {
  it.each<[string | null, string | null]>([
    ['AED', 'AED'],
    ['aed', 'AED'],
    ['Dhs', 'AED'],
    ['Dhs.', 'AED'],
    ['DH', 'AED'],
    ['Dirhams', 'AED'],
    ['د.إ', 'AED'],
    ['درهم', 'AED'],
    ['$', 'USD'],
    ['US$', 'USD'],
    ['U.S.$', 'USD'],
    ['USD', 'USD'],
    ['€', 'EUR'],
    ['Euro', 'EUR'],
    ['£', 'GBP'],
    ['SR', 'SAR'],
    ['SAR', 'SAR'],
    ['ر.س', 'SAR'],
    ['₹', 'INR'],
    ['Rs.', 'INR'],
    ['INR', 'INR'],
    ['QR', 'QAR'],
    ['QAR', 'QAR'],
    ['R.O.', 'OMR'],
    ['OMR', 'OMR'],
    ['KD', 'KWD'],
    ['KWD', 'KWD'],
    ['BD', 'BHD'],
    ['BHD', 'BHD'],
    // Any other ISO-looking code is kept; the FX check flags one without a rate.
    ['cny', 'CNY'],
    // Not recognised or missing: never a default.
    ['Dollars', null],
    ['US', null],
    ['', null],
    ['  ', null],
    [null, null],
  ])('%s → %s', (printed, code) => {
    expect(normalizeCurrency(printed)).toBe(code);
  });

  it('every alias is a code the money helpers accept', () => {
    for (const printed of ['Dhs', 'US$', '€', 'ر.س', '₹', 'QR', 'RO', 'KD', 'BD']) {
      expect(() => currencyExponent(normalizeCurrency(printed)!)).not.toThrow();
    }
  });
});
