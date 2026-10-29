import { crossCheck } from '@marsa/core/crosscheck';
import { sourceFromExtraction, sourceFromShipment } from '@marsa/core/crosscheck-sources';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { KCS_10342_EXTRACTIONS } from '@marsa/fixtures';
import { describe, expect, it } from 'vitest';
import {
  buildCheckView,
  markFor,
  pathLabel,
  readable,
  type ComparedDocument,
  type StoredCheckRow,
} from './view';

// The Document cross-check content for KCS-10342 (09-demo §1.6), from the engine's rows.

const docs: ComparedDocument[] = [
  {
    id: 'ci',
    docType: 'commercial_invoice',
    isDraft: false,
    createdAt: new Date('2026-10-24T06:15:00Z'),
    senderName: 'Gulf Steel Works LLC',
    senderOrgId: 'gsw',
    fromName: null,
    extracted: KCS_10342_EXTRACTIONS.commercialInvoice,
  },
  {
    id: 'bl',
    docType: 'bill_of_lading',
    isDraft: true,
    createdAt: new Date('2026-10-27T05:24:00Z'),
    senderName: 'MSC',
    senderOrgId: 'msc',
    fromName: null,
    extracted: KCS_10342_EXTRACTIONS.draftBl,
  },
  {
    id: 'pl',
    docType: 'packing_list',
    isDraft: false,
    createdAt: new Date('2026-10-24T06:16:00Z'),
    senderName: 'Gulf Steel Works LLC',
    senderOrgId: 'gsw',
    fromName: null,
    extracted: KCS_10342_EXTRACTIONS.packingList,
  },
];

function rows(): StoredCheckRow[] {
  const results = crossCheck(
    [
      ...docs.map((d) =>
        sourceFromExtraction({ id: d.id, docType: d.docType, isDraft: d.isDraft, extracted: d.extracted }),
      ),
      sourceFromShipment({
        containers: [{ number: 'MSKU4821930' }],
        originCode: 'AEJEA',
        destinationCode: 'INMUN',
        incoterm: 'CFR',
      }),
    ],
    DEFAULT_RULES.documents,
  );
  return results.map((r) => ({
    id: r.field,
    field: r.field,
    result: r.result,
    status: r.result === 'pass' ? 'resolved' : 'open',
    resolution: null,
    message: r.message,
    details: {
      values: r.values,
      suspect: r.suspect,
      majority: r.majority,
      digitsSwapped: r.digitsSwapped,
      currentResult: r.result,
    },
  }));
}

describe('buildCheckView (KCS-10342)', () => {
  const view = buildCheckView(rows(), docs, { shipperId: 'gsw' });

  it('columns in document order, 11 of 12 fields match', () => {
    expect(view.columns.map((c) => c.label)).toEqual([
      'Draft Bill of Lading',
      'Packing list',
      'Commercial invoice',
    ]);
    expect([view.matchCount, view.fieldCount]).toEqual([11, 12]);
    expect(view.columns.map((c) => [c.from, c.dated])).toEqual([
      ['MSC', '2026-10-26'],
      ['shipper', '2026-10-24'],
      ['shipper', '2026-10-24'],
    ]);
  });

  it('the mismatch first, then the main matches; the rest in one line', () => {
    expect(view.rows.map((r) => r.label)).toEqual([
      'Gross weight',
      'Shipper',
      'Consignee',
      'Container / seal',
      'Packages',
      'Description',
      'HS code',
      'Port of discharge',
    ]);
    expect(view.moreMatches).toEqual(['notify party', 'vessel', 'port of loading', 'Incoterm (CFR)']);
    const weight = view.rows[0]!;
    expect(weight).toMatchObject({ state: 'mismatch', chip: 'Digits swapped on B/L' });
    expect(weight.cells.get('bl')).toEqual({
      text: '18,400 kg',
      odd: true,
      page: 1,
      quote: 'GROSS WEIGHT: 18,400.000 KGS',
    });
    expect(weight.cells.get('pl')).toMatchObject({ text: '18,040 kg', odd: false });
  });

  it('phone summaries read like the mockup', () => {
    const summary = (label: string) => view.rows.find((r) => r.label === label)!.summary;
    expect(summary('Shipper')).toBe('Gulf Steel Works LLC, on all 3');
    expect(summary('Container / seal')).toBe('MSKU 4821930 / 0094412 · B/L and packing list');
    expect(summary('Packages')).toBe('42 bundles, on all 3');
    expect(summary('Description')).toBe('Welded steel pipes (invoice adds "galvanised")');
    expect(summary('HS code')).toBe('7306.30 · B/L and invoice');
    expect(summary('Port of discharge')).toBe('Mundra, India, on all 3');
  });

  it('the suggested fix comes from the majority', () => {
    expect(view.fix).toMatchObject({
      value: '18,040 kg',
      agreeing: ['packing list', 'invoice'],
      swapped: true,
    });
    expect(view.fix?.suspect?.prose).toBe('draft B/L');
  });

  it('previews the B/L and the packing list with the weights marked', () => {
    expect(view.previews.map((p) => p.column.label)).toEqual(['Draft Bill of Lading', 'Packing list']);
    expect(view.previews.every((p) => p.lines.length <= 6)).toBe(true);
    expect(view.previews[0]!.lines.find((l) => l.marks.length)?.marks).toEqual(['18,400.000 KGS']);
    expect(view.previews[1]!.lines.find((l) => l.marks.length)?.marks).toEqual(['18,040 KGS']);
  });

  it('a corrected or accepted mismatch says so', () => {
    const corrected = rows().map((r) =>
      r.field === 'gross_weight'
        ? {
            ...r,
            status: 'resolved' as const,
            resolution: 'corrected_document',
            details: { ...r.details, currentResult: 'pass' },
          }
        : r,
    );
    const v = buildCheckView(corrected, docs);
    expect(v.rows.find((r) => r.field === 'gross_weight')).toMatchObject({
      state: 'corrected',
      chip: 'Corrected',
    });
    expect(v.openMismatches).toEqual([]);
    expect(v.fix).toBeNull();
  });
});

describe('helpers', () => {
  it('readable keeps mixed case and acronyms', () => {
    expect(readable('shipper', 'GULF STEEL WORKS LLC')).toBe('Gulf Steel Works LLC');
    expect(readable('port_of_loading', 'JEBEL ALI, UNITED ARAB EMIRATES')).toBe(
      'Jebel Ali, United Arab Emirates',
    );
    expect(readable('description', 'WELDED STEEL PIPES')).toBe('Welded steel pipes');
    expect(readable('vessel', 'MSC TESSA')).toBe('MSC TESSA');
    expect(readable('shipper', 'Gulf Steel Works LLC')).toBe('Gulf Steel Works LLC');
  });

  it('markFor finds the value in its line', () => {
    expect(markFor('GROSS WEIGHT: 18,400.000 KGS', 18_400)).toEqual(['18,400.000 KGS']);
    expect(markFor('NET 17,860 KGS', 18_400)).toEqual([]);
    expect(markFor('SHIPPER: GULF STEEL WORKS LLC, JAFZA', 'Gulf Steel Works LLC')).toEqual([
      'GULF STEEL WORKS LLC',
    ]);
  });
});

describe('needs a person (06 §8.3)', () => {
  it('lists the values read too unclearly, with labels a person understands', () => {
    const unclear = {
      totals: { grossWeightKg: { value: 18_040, confidence: 0.4, source: { quote: null, page: 1 } } },
      shipper: { name: { value: 'Gulf Steel', confidence: 0.5, source: { quote: null, page: 1 } } },
      containerNumbers: [{ value: 'MSKU4821930', confidence: 0.99, source: { quote: null, page: 1 } }],
    };
    const v = buildCheckView([], [{ ...docs[2]!, status: 'needs_review', extracted: unclear }]);
    expect(v.needsReview).toEqual([
      {
        id: 'pl',
        label: 'Packing list',
        fields: [
          { path: 'totals.grossWeightKg', label: 'Gross weight', current: '18,040', numeric: true },
          { path: 'shipper.name', label: 'Shipper', current: 'Gulf Steel', numeric: false },
        ],
      },
    ]);
    expect(buildCheckView([], docs).needsReview).toEqual([]);
  });

  it('pathLabel', () => {
    expect(pathLabel('grossWeightKgTotal')).toBe('Gross weight');
    expect(pathLabel('containers.0.number')).toBe('Container number');
    expect(pathLabel('consignee.name')).toBe('Consignee');
    expect(pathLabel('blNumber')).toBe('B/L number');
    expect(pathLabel('lines.0.hsCode')).toBe('HS code');
  });
});
