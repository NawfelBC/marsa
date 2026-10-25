import { describe, expect, it } from 'vitest';
import { crossCheck } from './crosscheck';
import { documentLabel, sourceFromExtraction, sourceFromShipment } from './crosscheck-sources';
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
      source: { page: 1, quote: 'GROSS WEIGHT: 18,400.000 KGS' },
    });
    expect(s.values.containers?.value).toEqual(['MSKU4821930']);
    expect(s.values.hs_code?.value).toEqual(['7306.30']);
  });

  it('leaves out what the document does not show', () => {
    const s = sourceFromExtraction({ id: 'pl', docType: 'packing_list', isDraft: false, extracted: pl });
    expect(s.values.volume).toBeUndefined();
    expect(s.values.net_weight?.value).toBe(17_860);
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
  it('uses containers, ports, incoterm and B/L number, never booked weights', () => {
    const s = sourceFromShipment({
      containers: [{ number: 'MSKU4821930' }],
      originCode: 'AEJEA',
      destinationCode: 'INMUN',
      incoterm: 'CFR',
      mblNo: null,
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
          mblNo: null,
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
