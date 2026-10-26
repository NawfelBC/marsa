import { describe, expect, it } from 'vitest';
import { fieldsOf, gapText, mappingFromChoice, markupOf, priceText, stepOf } from './view';

// The tender screens' words and the mapping read back from the review form.

describe('tender view', () => {
  it.each([
    ['parsing', false, 1],
    ['mapping_review', false, 1],
    ['pricing', false, 2],
    ['review', true, 3],
    ['completed', true, 4],
    ['failed', false, 1],
    ['failed', true, 3],
  ] as const)('%s (lanes: %s) is step %s', (status, lanes, step) => expect(stepOf(status, lanes)).toBe(step));

  it('reads the confirmed mapping: one price column has no band, several are banded by header', () => {
    const headers = ['From', 'To', 'Min', '+45 kg', 'Notes'];
    expect(
      mappingFromChoice(
        {
          name: 'Air',
          include: true,
          headerRow: 0,
          fields: { 0: 'origin', 1: 'destination', 2: 'price', 3: 'price', 4: '' },
          defaultMode: 'air',
        },
        headers,
      ),
    ).toEqual({
      sheet: 'Air',
      headerRow: 0,
      columns: { origin: 0, destination: 1 },
      prices: [
        { column: 2, band: 'Min' },
        { column: 3, band: '+45 kg' },
      ],
      defaultMode: 'air',
    });
    const one = mappingFromChoice(
      {
        name: 'Sea',
        include: true,
        headerRow: 2,
        fields: { 0: 'origin', 1: 'destination', 2: 'mode', 3: 'price', x: 'origin' },
        defaultMode: 'sea_fcl',
      },
      ['A', 'B', 'C', 'D'],
    );
    expect(one.prices).toEqual([{ column: 3, band: null }]);
    expect(one.defaultMode).toBeNull();
    expect(fieldsOf(one)).toEqual({ 0: 'origin', 1: 'destination', 2: 'mode', 3: 'price' });
  });

  it('prices, markups and gap words', () => {
    expect(priceText([{ band: null, sellMinor: 230_300 }], 'USD')).toBe('USD 2,303');
    expect(
      priceText(
        [
          { band: 'Min', sellMinor: 34_200 },
          { band: '+45', sellMinor: 1_106 },
        ],
        'AED',
      ),
    ).toBe('Min AED 342 · +45 AED 11.06');
    expect(priceText([], 'USD')).toBeNull();
    expect(markupOf(230_300, 202_000)).toBe(14);
    expect(markupOf(100, null)).toBeNull();
    expect(gapText('no_rate')).toBe('No rate for this lane');
    expect(gapText(null)).toBeNull();
  });
});
