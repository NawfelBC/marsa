import { describe, expect, it } from 'vitest';
import { parsedFields } from './parsed-fields';

describe('parsedFields', () => {
  it('shows an extraction’s value and its quote', () => {
    expect(
      parsedFields({ grossWeightKg: { value: 420, evidence: 'total 420 kg', confidence: 0.94 } }),
    ).toEqual([{ field: 'grossWeightKg', value: '420', evidence: 'total 420 kg', confidence: 0.94 }]);
  });
  it('drops the quote from an object that has one but no value', () => {
    expect(parsedFields({ origin: { code: 'DXB', evidence: 'DXB to Frankfurt' } })[0]).toMatchObject({
      value: '{"code":"DXB"}',
      evidence: 'DXB to Frankfurt',
    });
  });
  it('keeps plain fields as they are', () => {
    expect(parsedFields({ classification: 'quote_request', confidence: 0.9 })).toEqual([
      { field: 'classification', value: 'quote_request', evidence: null, confidence: null },
      { field: 'confidence', value: '0.9', evidence: null, confidence: null },
    ]);
  });
  it('has no rows for output that is not an object', () => {
    expect(parsedFields(null)).toEqual([]);
    expect(parsedFields(['a'])).toEqual([]);
  });
  it('shortens long values', () => {
    const [row] = parsedFields({ lines: Array.from({ length: 40 }, (_, i) => ({ n: i })) });
    expect(row!.value.length).toBe(158);
    expect(row!.value.endsWith('…')).toBe(true);
  });
});
