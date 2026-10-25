import { describe, expect, it } from 'vitest';
import { crossCheck } from './crosscheck';
import { documentLabel, sourceFromExtraction, sourceFromShipment, unclearPaths } from './crosscheck-sources';
import { DEFAULT_RULES } from './rules';

const f = (value: unknown, confidence = 0.97, quote: string | null = null) => ({
  value,
  confidence,
  source: { quote, page: value === null ? null : 1 },
});
const party = (name: string | null) => ({ name: f(name), address: f(null), country: f(null) });

// The KCS-10342 extractions as the AI returns them (09-demo §1.6).
const bl = {
  blNumber: f('MEDU7724519'),
  shipper: party('GULF STEEL WORKS LLC'),
  consignee: party('MUNDRA PIPE TRADERS PVT LTD'),
  notifyParty: party('MUNDRA PIPE TRADERS PVT LTD'),
  vessel: f('MSC TESSA'),
  portOfLoading: f('JEBEL ALI, UNITED ARAB EMIRATES'),
  portOfDischarge: f('MUNDRA, INDIA'),
  containers: [{ number: f('MSKU4821930'), seal: f('0094412'), packages: f(42), grossWeightKg: f(18_400) }],
  packagesTotal: f(42),
  grossWeightKgTotal: f(18_400, 0.96, 'GROSS WEIGHT: 18,400.000 KGS'),
  volumeCbmTotal: f(38.5),
  goodsDescription: f('WELDED STEEL PIPES'),
  hsCodes: [f('7306.30')],
};
const pl = {
  shipper: party('GULF STEEL WORKS LLC'),
  consignee: party('MUNDRA PIPE TRADERS PVT LTD'),
  totals: { packages: f(42), netWeightKg: f(17_860), grossWeightKg: f(18_040), volumeCbm: f(null) },
  containerNumbers: [f('MSKU4821930')],
  sealNumbers: [f('0094412')],
  portOfLoading: f('JEBEL ALI, UNITED ARAB EMIRATES'),
  portOfDischarge: f('MUNDRA, INDIA'),
};
const ci = {
  invoiceNumber: f('GSW-INV-2210'),
  seller: party('Gulf Steel Works LLC'),
  buyer: party('Mundra Pipe Traders Pvt Ltd'),
  consignee: party(null),
  notifyParty: party('Mundra Pipe Traders Pvt Ltd'),
  vessel: f('MSC TESSA 446E'),
  portOfLoading: f('Jebel Ali, United Arab Emirates'),
  portOfDischarge: f('Mundra, India'),
  currency: f('USD'),
  incoterm: f('CFR'),
  lines: [
    {
      description: f('Welded steel pipes, galvanised'),
      hsCode: f('7306.30'),
      amount: f(25_725),
      countryOfOrigin: f('AE'),
    },
  ],
  packagesTotal: f(42),
  grossWeightKg: f(18_040),
  netWeightKg: f(null),
};

describe('sourceFromExtraction', () => {
  it('reads every comparable field of a B/L with its evidence', () => {
    const s = sourceFromExtraction({ id: 'bl', docType: 'bill_of_lading', isDraft: true, extracted: bl });
    expect(s.label).toBe('Draft Bill of Lading');
    expect(s.values.gross_weight).toEqual({
      value: 18_400,
      confidence: 0.96,
      path: 'grossWeightKgTotal',
      source: { page: 1, quote: 'GROSS WEIGHT: 18,400.000 KGS' },
    });
    expect(s.values.containers?.value).toEqual([{ number: 'MSKU4821930', seal: '0094412' }]);
    expect(s.values.packages?.unit).toBeUndefined();
    expect(s.values.hs_code?.value).toEqual(['7306.30']);
  });

  it('leaves out what the document does not show', () => {
    const s = sourceFromExtraction({ id: 'pl', docType: 'packing_list', isDraft: false, extracted: pl });
    expect(s.values.volume).toBeUndefined();
    expect(s.values.net_weight?.value).toBe(17_860);
    expect(s.values.containers?.value).toEqual([{ number: 'MSKU4821930', seal: '0094412' }]);
  });

  it('falls back to the buyer when the invoice names no consignee', () => {
    const s = sourceFromExtraction({
      id: 'ci',
      docType: 'commercial_invoice',
      isDraft: false,
      extracted: ci,
    });
    expect(s.values.consignee?.value).toBe('Mundra Pipe Traders Pvt Ltd');
    expect(s.values.country_of_origin?.value).toBe('AE');
    expect(s.values.description?.value).toBe('Welded steel pipes, galvanised');
    expect(
      sourceFromExtraction({
        id: 'ci',
        docType: 'commercial_invoice',
        isDraft: false,
        extracted: { packagesTotal: f(42), lines: [{ unit: f('BUNDLES') }] },
      }).values.packages,
    ).toMatchObject({ value: 42, unit: 'bundles' });
  });

  it('a list of fields takes the lowest confidence; mixed origins give no single country', () => {
    const s = sourceFromExtraction({
      id: 'ci',
      docType: 'commercial_invoice',
      isDraft: false,
      extracted: {
        lines: [
          { hsCode: f('7306.30', 0.95), countryOfOrigin: f('AE') },
          { hsCode: f('7306.40', 0.7), countryOfOrigin: f('IN') },
        ],
      },
    });
    expect(s.values.hs_code).toMatchObject({ value: ['7306.30', '7306.40'], confidence: 0.7 });
    expect(s.values.country_of_origin).toBeUndefined();
  });

  it('a garbled extraction gives an empty source rather than an error', () => {
    for (const extracted of [null, 'text', [], { shipper: 'not a field' }]) {
      expect(
        sourceFromExtraction({ id: 'x', docType: 'bill_of_lading', isDraft: false, extracted }).values,
      ).toEqual({});
    }
    expect(
      sourceFromExtraction({ id: 'x', docType: 'rate_sheet', isDraft: false, extracted: bl }).values,
    ).toEqual({});
  });
});

describe('sourceFromShipment', () => {
  it('uses containers, ports and incoterm, never booked weights or the B/L number', () => {
    const s = sourceFromShipment({
      containers: [{ number: 'MSKU4821930' }],
      originCode: 'AEJEA',
      destinationCode: 'INMUN',
      incoterm: 'CFR',
    });
    expect(Object.keys(s.values).sort()).toEqual([
      'containers',
      'incoterm',
      'port_of_discharge',
      'port_of_loading',
    ]);
    expect(s.documentId).toBeNull();
  });
});

describe('the KCS-10342 check end to end from extractions', () => {
  it('gives 12 rows: 11 match and the gross weight fails on the draft B/L', () => {
    const rows = crossCheck(
      [
        sourceFromExtraction({ id: 'bl', docType: 'bill_of_lading', isDraft: true, extracted: bl }),
        sourceFromExtraction({ id: 'pl', docType: 'packing_list', isDraft: false, extracted: pl }),
        sourceFromExtraction({ id: 'ci', docType: 'commercial_invoice', isDraft: false, extracted: ci }),
        sourceFromShipment({
          containers: [{ number: 'MSKU4821930' }],
          originCode: 'AEJEA',
          destinationCode: 'INMUN',
          incoterm: 'CFR',
        }),
      ],
      DEFAULT_RULES.documents,
    );
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.result === 'pass')).toHaveLength(11);
    expect(rows.find((r) => r.result !== 'pass')).toMatchObject({
      field: 'gross_weight',
      result: 'fail',
      message: 'Digits swapped on B/L',
      suspect: 'bl',
    });
  });
});

describe('documentLabel', () => {
  it('names drafts and unknown types', () => {
    expect(documentLabel('packing_list', false)).toBe('Packing list');
    expect(documentLabel('export_declaration', false)).toBe('export declaration');
  });
});

describe('sourceFromExtraction: other document types and odd evidence', () => {
  const src = (docType: string, extracted: unknown) =>
    sourceFromExtraction({ id: 'd', docType, isDraft: false, extracted }).values;

  it('an air waybill gives pieces, weight, goods and airports', () => {
    expect(
      Object.keys(
        src('air_waybill', {
          shipper: party('A'),
          pieces: f(3),
          grossWeightKg: f(120),
          natureOfGoods: f('Spare parts'),
          airportOfDeparture: f('DXB'),
          airportOfDestination: f('FRA'),
        }),
      ).sort(),
    ).toEqual(['description', 'gross_weight', 'packages', 'port_of_discharge', 'port_of_loading', 'shipper']);
  });

  it('a certificate of origin, an arrival notice and a delivery order', () => {
    expect(
      src('certificate_of_origin', {
        exporter: party('A'),
        countryOfOrigin: f('AE'),
        goods: [{ hsCode: f('7306.30'), description: f('Pipes') }],
        invoiceReference: f('INV-1'),
      }),
    ).toMatchObject({
      shipper: { value: 'A' },
      country_of_origin: { value: 'AE' },
      invoice_reference: { value: 'INV-1' },
    });
    expect(
      Object.keys(src('arrival_notice', { blNumber: f('X1'), vessel: f('V'), consignee: party('C') })).sort(),
    ).toEqual(['bl_number', 'consignee', 'vessel']);
    expect(
      src('delivery_order', { containers: [f('MSKU4821930')], blNumber: f('X1') }).containers?.value,
    ).toEqual(['MSKU4821930']);
  });

  it('missing or malformed evidence still gives a value', () => {
    const s = src('packing_list', {
      totals: {
        packages: { value: 42, confidence: 0.9 },
        grossWeightKg: { value: 1, source: { page: 'one', quote: 5 } },
      },
      containerNumbers: [{ value: 'MSKU4821930', confidence: 0.9 }],
    });
    expect(s.packages).toEqual({ value: 42, confidence: 0.9, path: 'totals.packages' });
    expect(s.gross_weight).toEqual({
      value: 1,
      confidence: 0,
      path: 'totals.grossWeightKg',
      source: { page: null, quote: null },
    });
    expect(s.containers).toEqual({ value: [{ number: 'MSKU4821930', seal: null }], confidence: 0.9 });
  });

  it('a value that is not a list passes through the line helpers', () => {
    expect(src('commercial_invoice', { lines: 'not a list' })).toEqual({});
  });
});

describe('unclearPaths (06 §8.3)', () => {
  it('lists values read below the threshold, never empty ones', () => {
    expect(
      unclearPaths({
        totals: { grossWeightKg: f(18_040, 0.4), netWeightKg: f(null, 0.1) },
        containers: [{ number: f('MSKU4821930', 0.59) }, { number: f('MSCU6612083', 0.9) }],
        notes: null,
        odd: { value: 1, confidence: 'high' },
      }),
    ).toEqual(['totals.grossWeightKg', 'containers.0.number']);
    expect(unclearPaths({ x: f(1, 0.7) }, 0.85)).toEqual(['x']);
    expect(unclearPaths(null)).toEqual([]);
  });
});
