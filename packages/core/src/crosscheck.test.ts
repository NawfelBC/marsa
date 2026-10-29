import { describe, expect, it } from 'vitest';
import {
  crossCheck,
  invoiceArithmetic,
  similarity,
  wrongShipment,
  type CrossSource,
  type SourceValue,
} from './crosscheck';
import { DEFAULT_RULES } from './rules';

const tolerances = DEFAULT_RULES.documents;
const v = (value: unknown, confidence = 0.97): SourceValue => ({ value, confidence });
const src = (documentId: string | null, docType: string, values: CrossSource['values']): CrossSource => ({
  documentId,
  docType,
  label: docType,
  values,
});

describe('crossCheck: the KCS-10342 set (09-demo §1.6)', () => {
  const bl = src('bl', 'bill_of_lading', {
    shipper: v('GULF STEEL WORKS LLC'),
    consignee: v('MUNDRA PIPE TRADERS PVT LTD'),
    notify_party: v('MUNDRA PIPE TRADERS PVT LTD'),
    containers: v([{ number: 'MSKU4821930', seal: '0094412' }]),
    packages: v(42),
    gross_weight: v(18_400),
    description: v('WELDED STEEL PIPES'),
    hs_code: v(['7306.30']),
    port_of_loading: v('JEBEL ALI, UNITED ARAB EMIRATES'),
    port_of_discharge: v('MUNDRA, INDIA'),
    vessel: v('MSC TESSA'),
    bl_number: v('MEDU7724519'),
  });
  const pl = src('pl', 'packing_list', {
    shipper: v('Gulf Steel Works LLC'),
    consignee: v('Mundra Pipe Traders Pvt Ltd'),
    containers: v(['MSKU4821930']),
    packages: v(42),
    gross_weight: v(18_040),
    net_weight: v(17_860),
  });
  const ci = src('ci', 'commercial_invoice', {
    shipper: v('Gulf Steel Works L.L.C.'),
    consignee: v('Mundra Pipe Traders Private Limited'),
    packages: v(42),
    gross_weight: v(18_040),
    description: v('Welded steel pipes, galvanised'),
    hs_code: v(['730630']),
    incoterm: v('CFR'),
    currency: v('USD'),
  });
  const shipment = src(null, 'shipment', {
    containers: v(['MSKU 4821930']),
    port_of_loading: v('AEJEA'),
    port_of_discharge: v('INMUN'),
    incoterm: v('CFR'),
    vessel: v('MSC Tessa'),
    notify_party: v('Mundra Pipe Traders'),
  });

  const rows = crossCheck([bl, pl, ci, shipment], tolerances);

  it('compares exactly the 12 fields shown on two or more sources', () => {
    expect(rows.map((r) => r.field).sort()).toEqual(
      [
        'consignee',
        'containers',
        'description',
        'gross_weight',
        'hs_code',
        'incoterm',
        'notify_party',
        'packages',
        'port_of_discharge',
        'port_of_loading',
        'shipper',
        'vessel',
      ].sort(),
    );
  });

  it('11 match and the gross weight fails with digits swapped on the B/L', () => {
    expect(rows.filter((r) => r.result === 'pass')).toHaveLength(11);
    const weight = rows.find((r) => r.field === 'gross_weight')!;
    expect(weight).toMatchObject({
      result: 'fail',
      severity: 'crit',
      message: 'Digits swapped on B/L',
      suspect: 'bl',
      majority: 18_040,
      digitsSwapped: true,
    });
  });
});

describe('crossCheck: tolerances (03 §3.2, rules.documents)', () => {
  const weights = (a: number, b: number) =>
    crossCheck(
      [src('a', 'bill_of_lading', { gross_weight: v(a) }), src('b', 'packing_list', { gross_weight: v(b) })],
      tolerances,
    )[0]!.result;

  it.each([
    [10_000, 10_049, 'pass'], // 0.49%
    [10_000, 10_051, 'fail'], // 0.51%
    [400, 405, 'pass'], // within the 5 kg floor
    [400, 405.5, 'fail'],
    [18_400, 18_040, 'fail'],
  ])('%d kg vs %d kg → %s', (a, b, expected) => {
    expect(weights(a, b)).toBe(expected);
  });

  it('volume within 1% or 0.05 cbm', () => {
    const vol = (a: number, b: number) =>
      crossCheck(
        [src('a', 'bill_of_lading', { volume: v(a) }), src('b', 'packing_list', { volume: v(b) })],
        tolerances,
      )[0]!.result;
    expect(vol(38.5, 38.88)).toBe('pass');
    expect(vol(38.5, 38.9)).toBe('fail');
    expect(vol(2, 2.05)).toBe('pass');
  });

  it('honours the tenant tolerance rules', () => {
    const loose = { ...tolerances, weightTolerance: { percent: 3, absoluteKg: 5 } };
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { gross_weight: v(18_400) }),
        src('b', 'packing_list', { gross_weight: v(18_040) }),
      ],
      loose,
    );
    expect(row!.result).toBe('pass');
  });

  it('package counts are exact', () => {
    const [row] = crossCheck(
      [src('a', 'bill_of_lading', { packages: v(42) }), src('b', 'packing_list', { packages: v(41) })],
      tolerances,
    );
    expect(row).toMatchObject({ result: 'fail', message: 'Packages: 42 on the B/L; 41 on the packing list' });
  });

  it('with exact piece counts switched off, a different count is a warning, never a fail', () => {
    const relaxed = { ...tolerances, pieceCountExact: false };
    const [row] = crossCheck(
      [src('a', 'bill_of_lading', { packages: v(42) }), src('b', 'packing_list', { packages: v(41) })],
      relaxed,
    );
    expect(row!.result).toBe('warn');
    const [same] = crossCheck(
      [src('a', 'bill_of_lading', { packages: v(42) }), src('b', 'packing_list', { packages: v(42) })],
      relaxed,
    );
    expect(same!.result).toBe('pass');
  });
});

describe('crossCheck: names', () => {
  const names = (a: string, b: string) =>
    crossCheck(
      [src('a', 'bill_of_lading', { consignee: v(a) }), src('b', 'packing_list', { consignee: v(b) })],
      tolerances,
    )[0]!;

  it.each([
    ['Al Noor Trading LLC', 'AL NOOR TRADING L.L.C.', 'pass'],
    ['Al Noor Trading LLC', 'Trading Al Noor', 'pass'],
    ['Al Noor Trading LLC', 'Al Nour Trading Co', 'pass'],
    ['Mundra Pipe Traders Pvt Ltd', 'Mundra Pipes Trading', 'warn'],
    ['Al Noor Trading LLC', 'Al Noor General Trading', 'warn'],
    ['Al Noor Trading LLC', 'Gulf Steel Works LLC', 'fail'],
  ])('%s vs %s → %s', (a, b, expected) => {
    expect(names(a, b).result).toBe(expected);
  });

  it('an Arabic name against a Latin one asks a person to verify', () => {
    const row = names('شركة الخليج للصلب ذ.م.م', 'Gulf Steel Works LLC');
    expect(row).toMatchObject({
      result: 'warn',
      message: 'Consignee is in Arabic on one document — please verify',
    });
    expect(names('شركة الخليج للصلب ذ.م.م', 'شركة الخليج للصلب').result).toBe('pass');
  });

  it('a different name says so in plain words', () => {
    expect(names('Al Noor Trading LLC', 'Gulf Steel Works LLC').message).toBe('Different consignee name');
  });
});

describe('crossCheck: identifiers and soft fields', () => {
  it('containers compare as a set regardless of spacing and order', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', {
          containers: v([{ number: 'MSKU 4821930' }, { number: 'MSCU6612083' }]),
        }),
        src('b', 'packing_list', { containers: v(['MSCU6612083', 'MSKU4821930']) }),
      ],
      tolerances,
    );
    expect(row!.result).toBe('pass');
  });

  it('a missing container fails', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { containers: v(['MSKU4821930', 'MSCU6612083']) }),
        src('b', 'packing_list', { containers: v(['MSKU4821930']) }),
      ],
      tolerances,
    );
    expect(row!.result).toBe('fail');
  });

  it('HS codes compare on the first 6 digits', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { hs_code: v(['7306.30.10']) }),
        src('b', 'commercial_invoice', { hs_code: v(['730630']) }),
      ],
      tolerances,
    );
    expect(row!.result).toBe('pass');
  });

  it('a vessel matches with or without its voyage', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { vessel: v('MSC TESSA') }),
        src('b', 'commercial_invoice', { vessel: v('MSC Tessa 446E') }),
      ],
      tolerances,
    );
    expect(row!.result).toBe('pass');
  });

  it('ports compare by UN/LOCODE across spellings', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { port_of_loading: v('JABAL ALI') }),
        src('b', 'shipment', { port_of_loading: v('Jebel Ali, UAE') }),
      ],
      tolerances,
    );
    expect(row!.result).toBe('pass');
  });

  it('a description matches whatever the package count and words around it', () => {
    const desc = (a: string, b: string) =>
      crossCheck(
        [
          src('a', 'bill_of_lading', { description: v(a) }),
          src('b', 'commercial_invoice', { description: v(b) }),
        ],
        tolerances,
      )[0]!.result;
    expect(desc('42 BUNDLES WELDED STEEL PIPES', 'Welded steel pipes, galvanised')).toBe('pass');
    expect(desc('Welded steel pipes', 'Welded steel pipes, galvanised')).toBe('pass');
    expect(desc('STC 1200 CARTONS OF CERAMIC TILES', 'Ceramic floor tiles')).toBe('pass');
    expect(desc('Welded steel pipes', 'Ceramic floor tiles')).toBe('warn');
  });

  it('a different description, vessel or currency only warns', () => {
    const rows = crossCheck(
      [
        src('a', 'bill_of_lading', {
          description: v('Welded steel pipes'),
          vessel: v('MSC TESSA'),
          currency: v('USD'),
        }),
        src('b', 'commercial_invoice', {
          description: v('Ceramic floor tiles'),
          vessel: v('MSC ANNA'),
          currency: v('AED'),
        }),
      ],
      tolerances,
    );
    expect(rows.map((r) => [r.field, r.result])).toEqual([
      ['description', 'warn'],
      ['vessel', 'warn'],
      ['currency', 'warn'],
    ]);
  });
});

describe('crossCheck: what gives no row and low confidence (06 §8.3)', () => {
  it('a field on only one source gives no row; empty values do not count', () => {
    const rows = crossCheck(
      [
        src('a', 'bill_of_lading', { gross_weight: v(18_400), volume: v(38.5), hs_code: v([]) }),
        src('b', 'packing_list', { gross_weight: v(null), hs_code: v(['7306.30']) }),
      ],
      tolerances,
    );
    expect(rows).toEqual([]);
  });

  it('a value below 0.60 is not used', () => {
    const rows = crossCheck(
      [
        src('a', 'bill_of_lading', { gross_weight: v(18_400, 0.5) }),
        src('b', 'packing_list', { gross_weight: v(18_040) }),
      ],
      tolerances,
    );
    expect(rows).toEqual([]);
  });

  it('a disagreement involving a value read below 0.85 is a warning to verify, never a hard fail', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { gross_weight: v(18_400, 0.7) }),
        src('b', 'packing_list', { gross_weight: v(18_040) }),
      ],
      tolerances,
    );
    expect(row).toMatchObject({ result: 'warn', lowConfidence: true });
    expect(row!.message).toContain('please verify');
  });

  it('with two sources disagreeing there is no suspect; the shipment record is never the suspect', () => {
    const two = crossCheck(
      [src('a', 'bill_of_lading', { packages: v(42) }), src('b', 'packing_list', { packages: v(41) })],
      tolerances,
    )[0]!;
    expect(two.suspect).toBeNull();
    const record = crossCheck(
      [
        src('a', 'bill_of_lading', { packages: v(42) }),
        src('b', 'packing_list', { packages: v(42) }),
        src(null, 'shipment', { packages: v(40) }),
      ],
      tolerances,
    )[0]!;
    // Only the record differs: a warning for a person, never a request to the carrier (review M2).
    expect(record).toMatchObject({
      result: 'warn',
      suspect: null,
      majority: 42,
      message: 'Packages: the documents say 42; the shipment record says 40',
    });
  });
});

describe('similarity', () => {
  it('ignores word order and repeats', () => {
    expect(similarity('steel gulf works', 'gulf steel works')).toBe(1);
    expect(similarity('', '')).toBe(1);
    expect(similarity('abc', 'xyz')).toBeLessThan(0.5);
  });
});

describe('invoiceArithmetic', () => {
  it('lines plus freight and insurance equal the total', () => {
    expect(invoiceArithmetic({ lines: [25_725], freight: 1_850, insurance: 0, total: 27_575 })).toEqual({
      ok: true,
      computed: 27_575,
      difference: 0,
    });
    expect(
      invoiceArithmetic({ lines: [100.1, 200.2], freight: null, insurance: null, total: 310 }),
    ).toMatchObject({
      ok: false,
      difference: 9.7,
    });
    expect(invoiceArithmetic({ lines: [], freight: null, insurance: null, total: 1 })).toBeNull();
  });
});

describe('wrongShipment (02 §3.2 edge case 5)', () => {
  const document = { documentId: 'ci', docType: 'commercial_invoice', label: 'Commercial invoice' };
  const others = new Map([
    ['MSKU4821930', [{ id: 's2', ref: 'KCS-10342' }]],
    ['MEDU7724519', [{ id: 's2', ref: 'KCS-10342' }]],
    ['MSCU6612083', [{ id: 's3', ref: 'KCS-10318' }]],
  ]);
  it('flags a document whose references all point at one other shipment', () => {
    const r = wrongShipment({
      document,
      refs: ['MSKU4821930', 'MEDU7724519'],
      shipmentRefs: ['KCS10400'],
      others,
    });
    expect(r).toMatchObject({
      result: 'fail',
      message: 'This document seems to belong to KCS-10342',
      majority: { shipmentId: 's2' },
    });
  });
  it('stays quiet when a reference matches this shipment, none is known, or they disagree', () => {
    expect(
      wrongShipment({ document, refs: ['MSKU4821930'], shipmentRefs: ['MSKU4821930'], others }),
    ).toBeNull();
    expect(wrongShipment({ document, refs: [], shipmentRefs: [], others })).toBeNull();
    expect(wrongShipment({ document, refs: ['XXXX'], shipmentRefs: [], others })).toBeNull();
    expect(
      wrongShipment({ document, refs: ['MSKU4821930', 'MSCU6612083'], shipmentRefs: [], others }),
    ).toBeNull();
  });
});

describe('crossCheck: more field shapes', () => {
  const two = (field: string, a: unknown, b: unknown, docB = 'packing_list') =>
    crossCheck(
      [src('a', 'bill_of_lading', { [field]: v(a) }), src('b', docB, { [field]: v(b) })],
      tolerances,
    )[0]!;

  it('net weights use the weight tolerance', () => {
    expect(two('net_weight', 17_860, 17_861).result).toBe('pass');
    expect(two('net_weight', 17_860, 17_680).result).toBe('fail');
  });

  it('a volume mismatch names both values with units', () => {
    expect(two('volume', 38.5, 42).message).toBe('Volume: 38.5 cbm on the B/L; 42 cbm on the packing list');
  });

  it('a weight mismatch without swapped digits names both values', () => {
    expect(two('gross_weight', 18_400, 17_000).message).toBe(
      'Gross weight: 18,400 kg on the B/L; 17,000 kg on the packing list',
    );
  });

  it('a single container or HS code may come as a plain value', () => {
    expect(two('containers', 'MSKU4821930', [{ number: 'MSKU 4821930' }]).result).toBe('pass');
    expect(two('containers', 'MSKU4821930', [{ seal: '1' }]).result).toBe('fail');
    expect(two('hs_code', '7306.30.00', ['730630']).result).toBe('pass');
  });

  it('the same currency matches', () => {
    expect(two('currency', 'USD', 'usd', 'commercial_invoice').result).toBe('pass');
  });

  it('an unknown document type is named in words', () => {
    expect(two('packages', 42, 41, 'road_consignment_note').message).toBe(
      'Packages: 42 on the B/L; 41 on the road consignment note',
    );
  });

  it('a mismatch on three sources split three ways has no suspect', () => {
    const [row] = crossCheck(
      [
        src('a', 'bill_of_lading', { packages: v(40) }),
        src('b', 'packing_list', { packages: v(41) }),
        src('c', 'commercial_invoice', { packages: v(42) }),
      ],
      tolerances,
    );
    expect(row).toMatchObject({ result: 'fail', suspect: null, majority: null });
  });

  it('digits swapped between two documents without a majority says so', () => {
    expect(two('gross_weight', 18_400, 18_040).message).toBe('Digits swapped');
  });
});

describe('crossCheck: identifiers compare without punctuation', () => {
  it.each([
    ['country_of_origin', 'AE', 'ae', 'pass'],
    ['invoice_reference', 'GSW-INV-2210', 'GSWINV2210', 'pass'],
    ['bl_number', 'MEDU 7724519', 'MEDU7724519', 'pass'],
    ['bl_number', 'MEDU7724519', 'MEDU7724591', 'fail'],
    ['shipment_reference', 'KCS-10342', 'KCS-10342', 'pass'],
  ])('%s: %s vs %s → %s', (field, a, b, expected) => {
    const [row] = crossCheck(
      [src('a', 'bill_of_lading', { [field]: v(a) }), src('b', 'commercial_invoice', { [field]: v(b) })],
      tolerances,
    );
    expect(row!.result).toBe(expected);
  });
});

describe('crossCheck: review fixes', () => {
  it('a value read unclearly does not soften a mismatch the clear values show (06 §8.3)', () => {
    const [row] = crossCheck(
      [
        src('bl', 'bill_of_lading', { gross_weight: v(18_400, 0.95) }),
        src('pl', 'packing_list', { gross_weight: v(18_040, 0.95) }),
        src('ci', 'commercial_invoice', { gross_weight: v(18_040, 0.7) }),
      ],
      tolerances,
    );
    expect(row).toMatchObject({ result: 'fail', lowConfidence: false, suspect: 'bl' });
  });

  it('when only the unclear value differs, it is a warning to verify', () => {
    const [row] = crossCheck(
      [
        src('bl', 'bill_of_lading', { gross_weight: v(18_400, 0.7) }),
        src('pl', 'packing_list', { gross_weight: v(18_040, 0.95) }),
        src('ci', 'commercial_invoice', { gross_weight: v(18_040, 0.95) }),
      ],
      tolerances,
    );
    expect(row).toMatchObject({ result: 'warn', lowConfidence: true });
  });

  it('grouping does not depend on the order of the documents', () => {
    // 1,000 and 1,009 are each within 5 kg of 1,004.5 but not of each other.
    const values = [1_000, 1_004.5, 1_009];
    const results = [values, [...values].reverse(), [1_004.5, 1_000, 1_009]].map(
      (order) =>
        crossCheck(
          order.map((w, i) => src(`d${i}`, 'packing_list', { gross_weight: v(w) })),
          tolerances,
        )[0]!.result,
    );
    expect(new Set(results).size).toBe(1);
  });
});

describe('package counts with their unit (B156)', () => {
  const packages = (a: SourceValue, b: SourceValue) =>
    crossCheck(
      [src('bl', 'bill_of_lading', { packages: a }), src('pl', 'packing_list', { packages: b })],
      tolerances,
    ).find((r) => r.field === 'packages')!;
  const u = (value: number, unit?: string): SourceValue => ({ ...v(value), ...(unit ? { unit } : {}) });

  it.each<[string, SourceValue, SourceValue, string, string | null]>([
    // "3 PLT STC 120 CTNS" against a packing list of 120 cartons: two ways of counting, not a mismatch.
    [
      'pallets against cartons',
      u(3, 'plt'),
      u(120, 'cartons'),
      'warn',
      'Packages counted in different units: 3 plt, 120 cartons',
    ],
    ['same unit in other words, different count', u(42, 'bundles'), u(41, 'bdls'), 'fail', null],
    ['one unit missing: compared as counts', u(42, 'bundles'), u(41), 'fail', null],
    ['a generic "packages" is no unit', u(3, 'pkgs'), u(120, 'cartons'), 'fail', null],
    ['an unknown unit word is compared as it is', u(3, 'drums'), u(120, 'cartons'), 'warn', null],
    ['a unit of punctuation is no unit', u(3, '-'), u(120, 'cartons'), 'fail', null],
    ['an unlisted word is its own unit', u(3, 'sacks'), u(120, 'cartons'), 'warn', null],
    ['the same count in different words', u(42, 'ctns'), u(42, 'cartons'), 'pass', 'Match'],
  ])('%s', (_name, a, b, result, message) => {
    const r = packages(a, b);
    expect(r.result).toBe(result);
    if (message) expect(r.message).toBe(message);
  });
});
