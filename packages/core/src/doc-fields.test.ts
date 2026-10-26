import { describe, expect, it } from 'vitest';
import { extractedFields, fieldLabel } from './doc-fields';

const field = (value: unknown, confidence = 0.98, quote: string | null = String(value)) => ({
  value,
  confidence,
  source: { quote, page: 1 },
});

describe('extractedFields (02 §2.6: the document viewer shows each field with its confidence)', () => {
  it('flattens nested fields and lists in reading order, leaving out empty values', () => {
    const rows = extractedFields({
      blNumber: field('CMDU3890718', 0.99),
      shipper: { name: field('Gulf Steel Works LLC'), address: field(null, 1, null), trn: field('100234') },
      containers: [{ number: field('MSCU6612083', 0.55), seal: field('SL-2231') }],
      grossWeightKg: field(18900),
      isDraft: field(true),
    });
    expect(rows.map((r) => [r.path, r.label, r.value, r.confidence, r.unclear])).toEqual([
      ['blNumber', 'B/L number', 'CMDU3890718', 0.99, false],
      ['shipper.name', 'Shipper · name', 'Gulf Steel Works LLC', 0.98, false],
      ['shipper.trn', 'Shipper · TRN', '100234', 0.98, false],
      ['containers.0.number', 'Container 1 · number', 'MSCU6612083', 0.55, true],
      ['containers.0.seal', 'Container 1 · seal', 'SL-2231', 0.98, false],
      ['grossWeightKg', 'Gross weight (kg)', '18900', 0.98, false],
      ['isDraft', 'Draft', 'Yes', 0.98, false],
    ]);
    expect(rows[0]!.quote).toBe('CMDU3890718');
  });

  it('nothing read is no fields', () => {
    expect(extractedFields(null)).toEqual([]);
    expect(extractedFields({ note: 'free text' })).toEqual([]);
  });

  it.each([
    ['portOfLoading', 'Port of loading'],
    ['hsCode', 'HS code'],
    ['trn', 'TRN'],
  ])('%s → %s', (key, label) => expect(fieldLabel(key)).toBe(label));
});
