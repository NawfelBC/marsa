import { describe, expect, it } from 'vitest';
import {
  checkField,
  normalizeText,
  numbersIn,
  overallConfidence,
  quoteFound,
  ungroundedNumbers,
  valueInQuote,
} from './evidence';

const now = new Date('2026-10-27T05:46:00Z');

describe('evidence (06 §8.2)', () => {
  it('normalises Arabic diacritics, tatweel and digits', () => {
    expect(normalizeText('الوزن  ٤٢٠ كـجم')).toBe('الوزن 420 كجم');
    expect(normalizeText('Weight ۱۸')).toBe('weight 18');
  });

  it('finds quotes exactly or fuzzily, and numbers in text', () => {
    const body = 'Hi, pls quote air freight DXB to Frankfurt,\n3 pallets 120x80x100 cm, total 420 kg';
    expect(quoteFound(body, 'DXB to Frankfurt')).toBe(true);
    expect(quoteFound(body, '3 pallets 120x80x100 cm, total 420 kg')).toBe(true);
    expect(quoteFound(body, 'sea freight to Hamburg')).toBe(false);
    expect(quoteFound(body, '')).toBe(false);
    expect(numbersIn('18,400 kg vs 5,478.50 and ٤٢٠')).toEqual([18400, 5478.5, 420]);
    expect(numbersIn('المبلغ ٥٬٤٧٨٫٥٠ درهم')).toEqual([5478.5]);
    expect(valueInQuote(420, 'total 420 kg')).toBe(true);
    expect(valueInQuote(480, 'total 420 kg')).toBe(false);
    expect(valueInQuote('MSCU6612083', 'container MSCU 661208-3')).toBe(true);
    expect(valueInQuote(true, 'anything')).toBe(true);
  });

  it.each<[string, number[]]>([
    ['EUR 1.200,50', [1200.5]],
    ['1 200,50', [1200.5]],
    ['1 200,50 and 1 200', [1200.5, 1200]],
    ["CHF 1'200.50", [1200.5]],
    ['1.234.567,89', [1234567.89]],
    ['1,234,567', [1234567]],
    ['USD 12,50', [12.5]],
    // Ambiguous: the English reading first.
    ['18,400 kg and 1.855', [18400, 1.855]],
    // Not one grouped number: each part.
    ['on 27.10.2026', [27.1, 2026]],
    ['120x80x100 cm, 3 pallets', [120, 80, 100, 3]],
  ])('reads %s (B153)', (text, numbers) => {
    expect(numbersIn(text)).toEqual(numbers);
  });

  it.each<[number, string, boolean]>([
    [1200.5, 'EUR 1.200,50', true],
    [1.2, 'EUR 1.200,50', false],
    [50, 'EUR 1.200,50', false],
    [1200.5, '1 200,50', true],
    // A lone separator before three digits: either reading is evidence.
    [1200, 'EUR 1.200', true],
    [1.2, 'EUR 1.200', true],
    [18.4, '18,400', true],
  ])('%s in "%s": %s', (value, quote, found) => {
    expect(valueInQuote(value, quote)).toBe(found);
  });

  it('a kilogram weight quoted in pounds must be the converted weight (B153)', () => {
    expect(valueInQuote(2205, '2,205 LBS', { kilograms: true })).toBe(false);
    expect(valueInQuote(1000, '2,205 LBS', { kilograms: true })).toBe(true);
    expect(valueInQuote(1000, 'weight 2205 pounds', { kilograms: true })).toBe(true);
    // Not a kilogram field: the number as written.
    expect(valueInQuote(2205, '2,205 LBS')).toBe(true);
    const lbs = checkField(
      { value: 2205, confidence: 0.9, source: { quote: '2,205 LBS', page: 1 } },
      { sourceText: null, now, kilograms: true },
    );
    expect(lbs).toEqual({ confidence: 0.63, flags: ['value_not_in_quote'] });
  });

  it('combines the model confidence with the checks', () => {
    const source = 'Container MSCU6612083, gross weight 18,900 kg';
    const ok = checkField(
      { value: 18900, confidence: 0.95, source: { quote: 'gross weight 18,900 kg', page: 1 } },
      { sourceText: source, now },
    );
    expect(ok).toEqual({ confidence: 0.95, flags: [] });
    const missing = checkField(
      { value: 18900, confidence: 0.9, source: { quote: 'weight 19 tonnes', page: 1 } },
      { sourceText: source, now },
    );
    expect(missing.flags).toEqual(['evidence_not_found', 'value_not_in_quote']);
    expect(missing.confidence).toBe(0.315);
    const badBox = checkField(
      { value: 'MSCU6612084', confidence: 0.9, source: { quote: 'Container MSCU6612084', page: 1 } },
      { sourceText: null, validator: 'container', now },
    );
    expect(badBox).toEqual({ confidence: 0.36, flags: ['validator_failed'] });
    expect(
      checkField(
        { value: '1000123', confidence: 1, source: { quote: null, page: null } },
        { sourceText: null, validator: 'trn', now },
      ).confidence,
    ).toBe(0.6);
    expect(
      checkField(
        { value: '2031-01-01', confidence: 1, source: { quote: null, page: null } },
        { sourceText: null, validator: 'date', now },
      ).confidence,
    ).toBe(0.6);
    expect(
      checkField(
        { value: '17612345675', confidence: 1, source: { quote: null, page: null } },
        { sourceText: null, validator: 'awb', now },
      ).confidence,
    ).toBe(1);
    expect(
      checkField(
        { value: null, confidence: 0, source: { quote: null, page: null } },
        { sourceText: source, now },
      ),
    ).toEqual({ confidence: 0, flags: [] });
    expect(overallConfidence([0.9, 0.62, 0.99])).toBe(0.62);
    expect(overallConfidence([])).toBe(0);
  });
});

describe('number guard (06 §6)', () => {
  it('flags numbers a draft invented', () => {
    const allowed = [581_600 / 100, 'MSCU 6612083', '29 October', 'KCS-10318'];
    expect(
      ungroundedNumbers('Our container MSCU 6612083 arrives on 29 October. Best AED 5,816.', allowed),
    ).toEqual([]);
    expect(ungroundedNumbers('Best price AED 5,900 for KCS-10318', allowed)).toEqual([5900]);
  });
});
