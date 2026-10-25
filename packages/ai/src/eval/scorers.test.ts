import { describe, expect, it } from 'vitest';
import { confusion, normalizeId, scoreField, setMatch, tokenSetRatio } from './scorers';

describe('scorers (06 §14)', () => {
  it.each([
    ['MSKU 482193-0', 'MSKU4821930'],
    ['maeu.2456/78901', 'MAEU245678901'],
    [null, ''],
  ])('normalizeId(%s) = %s', (input, out) => expect(normalizeId(input)).toBe(out));

  it('exact compares enums, booleans and nulls', () => {
    expect(scoreField('c', { value: 'quote_request', scorer: 'exact' }, 'quote_request').passed).toBe(true);
    expect(scoreField('c', { value: false, scorer: 'exact' }, true).passed).toBe(false);
    expect(scoreField('c', { value: null, scorer: 'exact' }, undefined).passed).toBe(true);
  });

  it('numeric allows 0.5 % or 0.01 by default, or the field tolerance', () => {
    const w = (actual: unknown, tolerance?: { absolute?: number; relative?: number }) =>
      scoreField('w', { value: 1000, scorer: 'numeric', tolerance }, actual).passed;
    expect(w(1004)).toBe(true);
    expect(w(1006)).toBe(false);
    expect(w('1000')).toBe(true);
    expect(w('n/a')).toBe(false);
    expect(w(null)).toBe(false);
    expect(w(1009, { absolute: 10 })).toBe(true);
    expect(scoreField('w', { value: null, scorer: 'numeric' }, null).passed).toBe(true);
  });

  it('fuzzyText ignores legal suffixes and word order', () => {
    expect(tokenSetRatio('Al Majid Trading LLC', 'al-majid trading l.l.c.')).toBe(1);
    expect(scoreField('n', { value: 'Gulf Homeware FZE', scorer: 'fuzzyText' }, 'Homeware Gulf').passed).toBe(
      true,
    );
    expect(scoreField('n', { value: 'Gulf Homeware', scorer: 'fuzzyText' }, 'Desert Foods').passed).toBe(
      false,
    );
  });

  it('setMatch gives precision, recall and F1 on normalised ids', () => {
    expect(setMatch(['MSKU4821930', 'MSCU6612083'], ['mscu 6612083'])).toEqual({
      precision: 1,
      recall: 0.5,
      f1: 2 / 3,
    });
    expect(setMatch([], [])).toEqual({ precision: 1, recall: 1, f1: 1 });
    const s = scoreField('refs', { value: ['A-1'], scorer: 'setMatch', critical: true }, ['a1']);
    expect(s).toMatchObject({ passed: true, score: 1, critical: true });
  });

  it('confusion reports accuracy, per-class accuracy and the matrix', () => {
    const c = confusion([
      { expected: 'quote_request', actual: 'quote_request' },
      { expected: 'quote_request', actual: 'supplier_invoice' },
      { expected: 'other', actual: 'other' },
      { expected: 'other', actual: null },
    ]);
    expect(c.accuracy).toBe(0.5);
    expect(c.perClass).toEqual([
      { label: 'other', total: 2, correct: 1, accuracy: 0.5 },
      { label: 'quote_request', total: 2, correct: 1, accuracy: 0.5 },
    ]);
    expect(c.matrix.quote_request).toEqual({ quote_request: 1, supplier_invoice: 1 });
    expect(c.matrix.other).toEqual({ other: 1, '(none)': 1 });
  });
});
