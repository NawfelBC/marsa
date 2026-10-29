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

describe('draft scorers', () => {
  it('language and contains', () => {
    expect(
      scoreField('body', { value: 'ar', scorer: 'language' }, 'عزيزي السيد حسن، نرجو إرسال الفاتورة').passed,
    ).toBe(true);
    expect(scoreField('body', { value: 'en', scorer: 'language' }, 'Dear Ms. Chen, KCS-10318').passed).toBe(
      true,
    );
    expect(scoreField('body', { value: 'ar', scorer: 'language' }, 'Dear Ms. Chen').passed).toBe(false);
    expect(
      scoreField(
        'body',
        { value: ['KCS-10318', 'commercial invoice'], scorer: 'contains' },
        'KCS-10318: the Commercial  invoice',
      ).passed,
    ).toBe(true);
    expect(scoreField('body', { value: ['MSCU6612083'], scorer: 'contains' }, 'nothing').score).toBe(0);
    expect(
      scoreField('t', { value: ['5,816'], scorer: 'contains' }, ['Al Majid quote, AED 5,816']).passed,
    ).toBe(true);
  });
});

describe('overlap', () => {
  it('passes when one cited source is expected; an empty expectation wants no citation', () => {
    expect(
      scoreField('citations', { value: ['sop-1', 'sop-2'], scorer: 'overlap' }, ['sop-9', 'SOP-2']).passed,
    ).toBe(true);
    expect(scoreField('citations', { value: ['sop-1'], scorer: 'overlap' }, ['sop-9']).passed).toBe(false);
    expect(scoreField('citations', { value: [], scorer: 'overlap' }, []).passed).toBe(true);
    expect(scoreField('citations', { value: [], scorer: 'overlap' }, ['x']).passed).toBe(false);
  });
});

describe('mapping', () => {
  it('passes when 95% of the ids get the expected code (null included)', () => {
    const wanted = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`l${i}`, i === 19 ? null : `C${i}`]),
    );
    const allRight = Object.entries(wanted).map(([id, code]) => ({ id, code }));
    expect(scoreField('items', { value: wanted, scorer: 'mapping' }, allRight).passed).toBe(true);
    const oneWrong = allRight.map((x, i) => (i === 0 ? { ...x, code: 'X' } : x));
    expect(scoreField('items', { value: wanted, scorer: 'mapping' }, oneWrong)).toMatchObject({
      passed: true,
      score: 0.95,
    });
    const twoWrong = oneWrong.map((x, i) => (i === 1 ? { ...x, code: 'Y' } : x));
    expect(scoreField('items', { value: wanted, scorer: 'mapping' }, twoWrong).passed).toBe(false);
    expect(scoreField('items', { value: {}, scorer: 'mapping' }, null).passed).toBe(true);
  });
});

describe('box scorer', () => {
  it('passes at IoU ≥ 0.5 on the 0–1000 grid, scores the IoU, and null expects no box', () => {
    const exact = scoreField('f', { value: [100, 100, 200, 300], scorer: 'box' }, [100, 100, 200, 300]);
    expect(exact).toMatchObject({ passed: true, score: 1 });
    const shifted = scoreField('f', { value: [100, 100, 200, 300], scorer: 'box' }, [100, 150, 200, 350]);
    expect(shifted.passed).toBe(true);
    expect(shifted.score).toBeCloseTo(0.6, 2);
    expect(scoreField('f', { value: [100, 100, 200, 300], scorer: 'box' }, [400, 400, 500, 500]).passed).toBe(
      false,
    );
    expect(scoreField('f', { value: [100, 100, 200, 300], scorer: 'box' }, null).passed).toBe(false);
    expect(scoreField('f', { value: null, scorer: 'box' }, null).passed).toBe(true);
    expect(scoreField('f', { value: null, scorer: 'box' }, [1, 1, 2, 2]).passed).toBe(false);
  });
});
