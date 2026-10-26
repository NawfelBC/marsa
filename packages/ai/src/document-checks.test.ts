import { describe, expect, it } from 'vitest';
import {
  checkCorrectionDraft,
  checkExtraction,
  checkIdentification,
  fieldsAt,
  verifyEvidence,
} from './document-checks';

// 06 §8.2 validators and §10 post-checks for document prompts.

const f = (value: unknown, confidence = 0.95) => ({ value, confidence, source: { quote: null, page: 1 } });
const now = new Date('2026-10-27T05:46:00Z');

describe('checkExtraction', () => {
  const bl = (container: string, onBoard = '2026-10-30') => ({
    blNumber: f('MEDU7724519'),
    containers: [{ number: f(container) }],
    packagesTotal: f(42),
    grossWeightKgTotal: f(18400, 0.9),
    shipper: { name: f('Gulf Steel Works LLC') },
    consignee: { name: f('Mundra Pipe Traders Pvt Ltd') },
    portOfLoading: f('Jebel Ali'),
    portOfDischarge: f(null, 1),
    onBoardDate: f(onBoard),
  });

  it('the document confidence is the lowest critical field that has a value', () =>
    expect(checkExtraction('bill_of_lading', bl('MSKU4821930'), now).confidence).toBe(0.9));

  it('a container number failing ISO 6346 is distrusted (× 0.4)', () => {
    const { data, confidence } = checkExtraction('bill_of_lading', bl('MSKU4821937'), now);
    expect(fieldsAt(data, 'containers.*.number')[0]!.confidence).toBe(0.38);
    expect(confidence).toBe(0.38);
  });

  it('a date more than two years away is distrusted (× 0.6), and the input is not mutated', () => {
    const input = bl('MSKU4821930', '2031-01-01');
    const { data } = checkExtraction('sea_waybill', input, now);
    expect(fieldsAt(data, 'onBoardDate')[0]!.confidence).toBe(0.57);
    expect(input.onBoardDate.confidence).toBe(0.95);
  });

  it('an AWB failing mod 7 is distrusted', () => {
    const { data } = checkExtraction('air_waybill', { awbNumber: f('176-12345606'), pieces: f(3) }, now);
    expect(fieldsAt(data, 'awbNumber')[0]!.confidence).toBe(0.38);
  });
});

describe('checkIdentification', () => {
  const doc = (docType: string, pageStart: number, pageEnd: number, confidence = 0.9) => ({
    docType: docType as 'bill_of_lading',
    pageStart,
    pageEnd,
    isDraft: false,
    title: null,
    confidence,
  });

  it('fills pages no document claims with "other"', () => {
    const r = checkIdentification(
      { documents: [doc('packing_list', 3, 3), doc('bill_of_lading', 1, 1, 0.8)], notes: null },
      4,
    );
    expect(r.ok && r.data.documents.map((d) => [d.docType, d.pageStart, d.pageEnd])).toEqual([
      ['bill_of_lading', 1, 1],
      ['other', 2, 2],
      ['packing_list', 3, 3],
      ['other', 4, 4],
    ]);
    expect(r.ok && r.confidence).toBe(0.8);
  });

  it('rejects ranges outside the file or overlapping', () => {
    expect(checkIdentification({ documents: [doc('bill_of_lading', 1, 3)], notes: null }, 2)).toMatchObject({
      ok: false,
    });
    expect(
      checkIdentification(
        { documents: [doc('bill_of_lading', 1, 2), doc('packing_list', 2, 3)], notes: null },
        3,
      ),
    ).toMatchObject({ ok: false });
  });
});

describe('checkCorrectionDraft (number guard)', () => {
  const input = {
    recipient: { name: 'MSC documentation, Jebel Ali', contactName: null, language: 'en' as const },
    shipmentRef: 'KCS-10342',
    document: { docType: 'bill_of_lading' as const, isDraft: true },
    mismatches: [
      {
        field: 'gross weight',
        values: [
          { docType: 'bill_of_lading', value: '18,400 kg' },
          { docType: 'packing_list', value: '18,040 kg' },
        ],
        message: 'Digits swapped on B/L',
      },
    ],
    signature: 'Kanzara Cargo Services',
  };

  it('accepts numbers from the input', () =>
    expect(
      checkCorrectionDraft(
        {
          subject: 'KCS-10342: draft B/L correction',
          body: 'The draft B/L shows 18,400 kg; the packing list shows 18,040 kg.',
          notes: null,
        },
        input,
      ),
    ).toEqual({ ok: true }));

  it('rejects an invented number', () =>
    expect(
      checkCorrectionDraft(
        { subject: 'KCS-10342', body: 'Please correct to 18,000 kg by 30 October.', notes: null },
        input,
      ),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('18000') }));
});

describe('verifyEvidence (06 §8.2)', () => {
  const f = (value: unknown, quote: string | null, confidence = 0.98) => ({
    value,
    confidence,
    source: { quote, page: 1 },
  });
  const text = [
    'SHIPPER: GULF STEEL WORKS LLC, JAFZA\nB/L NUMBER: MEDU7724519\nGROSS WEIGHT: 18,400.000 KGS\nCONTAINER: MSKU4821930 SEAL 0094412',
  ];
  const bl = () => ({
    blNumber: f('MEDU7724519', 'B/L NUMBER: MEDU7724519'),
    shipper: { name: f('GULF STEEL WORKS LLC', 'SHIPPER: GULF STEEL WORKS LLC'), country: f('AE', 'JAFZA') },
    grossWeightKgTotal: f(18_400, 'GROSS WEIGHT: 18,400.000 KGS'),
    packagesTotal: f(42, null),
    portOfLoading: f(null, null),
    containers: [{ number: f('MSKU4821930', 'CONTAINER: MSKU4821930') }],
  });

  it('grounded fields keep their confidence', () => {
    const r = verifyEvidence('bill_of_lading', { ...bl(), packagesTotal: f(null, null) }, text);
    expect(r.flags).toEqual([]);
    expect(r.confidence).toBe(0.98);
  });

  it('a quote missing from the text layer halves the confidence', () => {
    const data = { ...bl(), blNumber: f('MEDU7724519', 'BL NO. MEDU7724519 ISSUED AT DUBAI ON 26 OCT') };
    const r = verifyEvidence('bill_of_lading', data, text);
    expect(r.data.blNumber.confidence).toBe(0.49);
    expect(r.flags).toContainEqual({ path: 'blNumber', flag: 'evidence_not_found' });
    expect(r.confidence).toBe(0.49);
  });

  it('a field with a value but no quote is not grounded', () => {
    const r = verifyEvidence('bill_of_lading', bl(), text);
    expect(r.flags).toContainEqual({ path: 'packagesTotal', flag: 'evidence_not_found' });
  });

  it('a number not in its quote is lowered (× 0.7)', () => {
    const data = { ...bl(), grossWeightKgTotal: f(18_040, 'GROSS WEIGHT: 18,400.000 KGS') };
    const r = verifyEvidence('bill_of_lading', data, text);
    expect(r.data.grossWeightKgTotal.confidence).toBe(0.686);
    expect(r.flags).toContainEqual({ path: 'grossWeightKgTotal', flag: 'value_not_in_quote' });
  });

  it('a reference not in its quote is lowered; names and countries are not held to it', () => {
    const data = { ...bl(), containers: [{ number: f('MSKU4821937', 'CONTAINER: MSKU4821930') }] };
    const r = verifyEvidence('bill_of_lading', data, text);
    expect(r.flags).toEqual([
      { path: 'packagesTotal', flag: 'evidence_not_found' },
      { path: 'containers.0.number', flag: 'value_not_in_quote' },
    ]);
  });

  it.each([
    [18_400, '18.400,000 kg'],
    [8_165, '18,000 LBS'],
    [18_400, '18.4 MT'],
    [420, 'عدد الطرود: ٤٢٠'],
  ])('%d is found in "%s"', (value, quote) => {
    const r = verifyEvidence('packing_list', { totals: { grossWeightKg: f(value, quote) } }, null);
    expect(r.flags).toEqual([]);
  });

  it('a kilogram value read from pounds without converting is lowered (edge case 6)', () => {
    const r = verifyEvidence('packing_list', { totals: { grossWeightKg: f(40_000, '40,000 LBS') } }, null);
    expect(r.flags).toEqual([{ path: 'totals.grossWeightKg', flag: 'value_not_in_quote' }]);
    // A count in the same line is not a weight: no unit rule.
    expect(
      verifyEvidence('packing_list', { totals: { packages: f(42, '42 PKGS 40,000 LBS') } }, null).flags,
    ).toEqual([]);
  });

  it('scans have no text layer: only the value-in-quote check runs', () => {
    const data = { ...bl(), blNumber: f('MEDU7724519', 'something else') };
    const r = verifyEvidence('bill_of_lading', data, null);
    expect(r.flags).toEqual([{ path: 'blNumber', flag: 'value_not_in_quote' }]);
  });
});
