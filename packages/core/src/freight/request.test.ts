import { describe, expect, it } from 'vitest';
import {
  containerUnit,
  dgDetailsIn,
  nextWorkingDay,
  prepareRequest,
  projectWordIn,
  specialCargoOf,
  supplierNeeds,
  type RequestFacts,
  weekdayDate,
} from './request';

const WORKING = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
const ctx = {
  today: '2026-10-27',
  workingDays: [...WORKING],
  maxPieceCm: { l: 300, w: 200, h: 160 },
  formatDate: (d: string) => d,
};
const q1194: RequestFacts = {
  mode: 'air',
  origin: 'DXB',
  destination: 'Frankfurt',
  incoterm: null,
  pieces: 3,
  dimensions: [{ l: 120, w: 80, h: 100, unit: 'cm', qty: 3 }],
  grossWeight: 420,
  grossWeightUnit: 'kg',
  grossWeightIsPerPiece: false,
  volumeCbm: null,
  containers: [],
  isHazardous: 'no',
  temperatureControlled: null,
  readyDate: '2026-10-29',
};

describe('prepareRequest (02 §3.6 steps 3–5)', () => {
  it('Q-1194: complete, an export from DXB, nothing to ask or assume', () => {
    const r = prepareRequest(q1194, ctx);
    expect(r.missing).toEqual([]);
    expect(r.handToPerson).toBeNull();
    expect(r.assumptions).toEqual([]);
    expect(r.request).toMatchObject({
      mode: 'air',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      direction: 'export',
      grossKg: 420,
      pieceCount: 3,
      readyDate: '2026-10-29',
    });
    expect(r.request!.pieces).toEqual([{ l: 120, w: 80, h: 100, unit: 'cm', qty: 3 }]);
  });

  it('missing sizes and weight: questions, no price', () => {
    const r = prepareRequest({ ...q1194, dimensions: [], grossWeight: null }, ctx);
    expect(r.request).toBeNull();
    expect(r.missing.map((m) => m.field)).toEqual(['total weight', 'dimensions of each piece']);
  });

  it('missing origin or mode', () => {
    expect(prepareRequest({ ...q1194, origin: null }, ctx).missing.map((m) => m.field)).toEqual(['origin']);
    expect(prepareRequest({ ...q1194, mode: 'unknown' }, ctx).missing.map((m) => m.field)).toEqual([
      'transport mode',
    ]);
  });

  it('an unknown place goes to a person', () => {
    const r = prepareRequest({ ...q1194, destination: 'Atlantis' }, ctx);
    expect(r.handToPerson).toBe('Location not recognised: Atlantis');
    expect(r.request).toBeNull();
  });

  it('units: pounds, tonnes, per-piece weights, inches', () => {
    expect(prepareRequest({ ...q1194, grossWeight: 600, grossWeightUnit: 'lb' }, ctx).request!.grossKg).toBe(
      272.16,
    );
    expect(prepareRequest({ ...q1194, grossWeight: 1.2, grossWeightUnit: 't' }, ctx).request!.grossKg).toBe(
      1200,
    );
    expect(
      prepareRequest({ ...q1194, grossWeight: 180, grossWeightIsPerPiece: true, pieces: 4 }, ctx).request!
        .grossKg,
    ).toBe(720);
    const perPieceNoCount = prepareRequest(
      { ...q1194, grossWeight: 180, grossWeightIsPerPiece: true, pieces: null, dimensions: [] },
      ctx,
    );
    expect(perPieceNoCount.missing.map((m) => m.field)).toContain('number of pieces');
  });

  it('pieces of one size without a count take the piece count; a volume replaces sizes for air', () => {
    const r = prepareRequest(
      { ...q1194, dimensions: [{ l: 120, w: 80, h: 100, unit: null, qty: null }] },
      ctx,
    );
    expect(r.request!.pieces).toEqual([{ l: 120, w: 80, h: 100, unit: 'cm', qty: 3 }]);
    const v = prepareRequest({ ...q1194, dimensions: [], volumeCbm: 3.5 }, ctx);
    expect(v.request!.pieces).toEqual([{ l: 100, w: 100, h: 350, unit: 'cm', qty: 1 }]);
  });

  it('LCL with a volume, road without sizes', () => {
    expect(
      prepareRequest(
        {
          ...q1194,
          mode: 'sea_lcl',
          origin: 'Jebel Ali',
          destination: 'Mombasa',
          dimensions: [],
          volumeCbm: 4.2,
        },
        ctx,
      ).request,
    ).not.toBeNull();
    expect(
      prepareRequest(
        { ...q1194, mode: 'road', origin: 'Jebel Ali', destination: 'Riyadh', dimensions: [] },
        ctx,
      ).request,
    ).not.toBeNull();
  });

  it('FCL: container types to rate units; a missing type is asked; a reefer goes to a person', () => {
    const fcl = {
      ...q1194,
      mode: 'sea_fcl' as const,
      origin: 'Shanghai',
      destination: 'Jebel Ali',
      dimensions: [],
      grossWeight: null,
    };
    expect(
      prepareRequest({ ...fcl, containers: [{ type: '40HC', count: 2 }] }, ctx).request!.containers,
    ).toEqual([{ type: '40HC', count: 2, unit: 'per_40hc' }]);
    expect(
      prepareRequest({ ...fcl, containers: [{ type: null, count: 1 }] }, ctx).missing.map((m) => m.field),
    ).toEqual(['container type']);
    // B282: "24 tons per container" on 2 x 40HC is 48 t, nothing to ask.
    const perBox = prepareRequest(
      {
        ...fcl,
        grossWeight: 24,
        grossWeightUnit: 't',
        grossWeightIsPerPiece: true,
        pieces: null,
        containers: [{ type: '40HC', count: 2 }],
      },
      { ...ctx, requestText: '2 x 40HC, 24 tons per container' },
    );
    expect(perBox.missing).toEqual([]);
    expect(perBox.request!.grossKg).toBe(48_000);
    // "19 t each" on 2 x 20GP: tonnes each are containers.
    expect(
      prepareRequest(
        {
          ...fcl,
          grossWeight: 19,
          grossWeightUnit: 't',
          grossWeightIsPerPiece: true,
          pieces: null,
          containers: [{ type: '20GP', count: 2 }],
        },
        { ...ctx, requestText: '2x20GP of ghee in tins, 19 t each' },
      ).request!.grossKg,
    ).toBe(38_000);
    // Per carton, not per container: the customer is still asked for the number of pieces.
    const perCarton = prepareRequest(
      {
        ...fcl,
        grossWeight: 12,
        grossWeightIsPerPiece: true,
        pieces: null,
        containers: [{ type: '40HC', count: 1 }],
      },
      { ...ctx, requestText: '1x40HC, cartons TBC, 12 kg per carton' },
    );
    expect(perCarton.missing.map((m) => m.field)).toEqual(['number of pieces']);
    expect(prepareRequest({ ...fcl, containers: [] }, ctx).missing.map((m) => m.field)).toEqual([
      'container type and number',
    ]);
    expect(prepareRequest({ ...fcl, containers: [{ type: '40RF', count: 1 }] }, ctx).handToPerson).toBe(
      'Temperature-controlled cargo',
    );
  });

  it.each(['40OT', '20 open top', '40FR', "40' flat rack", '45HC', '20 tank', '40 platform'])(
    'special equipment (%s) goes to a person: it is never priced at a dry container rate',
    (type) => {
      const fcl = {
        ...q1194,
        mode: 'sea_fcl' as const,
        origin: 'Shanghai',
        destination: 'Jebel Ali',
        dimensions: [],
        grossWeight: null,
      };
      const r = prepareRequest({ ...fcl, containers: [{ type, count: 1 }] }, ctx);
      expect(r.handToPerson).toBe(`Special equipment (${type}): priced by a person`);
    },
  );

  it.each([
    ['hazardous', { isHazardous: 'yes' as const }, 'Hazardous cargo'],
    ['temperature', { temperatureControlled: 'yes' as const }, 'Temperature-controlled cargo'],
    [
      'oversize',
      { dimensions: [{ l: 400, w: 120, h: 100, unit: 'cm' as const, qty: 1 }] },
      'Oversize piece (400 × 120 × 100 cm)',
    ],
  ])('hand to a person: %s', (_l, over, reason) => {
    expect(prepareRequest({ ...q1194, ...over }, ctx).handToPerson).toBe(reason);
  });

  it('manual destinations and always-manual customers', () => {
    expect(prepareRequest(q1194, { ...ctx, manualDestinations: ['DEFRA'] }).handToPerson).toBe(
      'Destination priced by a person',
    );
    expect(prepareRequest(q1194, { ...ctx, alwaysManual: true }).handToPerson).toBe(
      'This customer is always priced by a person',
    );
  });

  it('ASAP, missing and past ready dates are priced for the next working day and say so', () => {
    expect(prepareRequest({ ...q1194, readyDate: 'asap' }, ctx)).toMatchObject({
      request: { readyDate: '2026-10-28' },
      assumptions: ['Ready as soon as possible: priced for 2026-10-28'],
    });
    // Words instead of a date are not a date: priced for the next working day, said so.
    expect(prepareRequest({ ...q1194, readyDate: 'next week' }, ctx)).toMatchObject({
      request: { readyDate: '2026-10-28' },
      assumptions: ['Ready date not given: priced for 2026-10-28'],
    });
    expect(prepareRequest({ ...q1194, readyDate: null }, ctx).assumptions).toEqual([
      'Ready date not given: priced for 2026-10-28',
    ]);
    expect(prepareRequest({ ...q1194, readyDate: '2026-10-01' }, ctx).assumptions).toEqual([
      'Ready date already past: priced for 2026-10-28',
    ]);
    expect(nextWorkingDay('2026-10-30', [...WORKING])).toBe('2026-11-02');
  });

  it.each([
    ['20GP', 'per_20'],
    ['20ft', 'per_20'],
    ["40'", 'per_40'],
    ['40 HC', 'per_40hc'],
    ['40HQ', 'per_40hc'],
    ['40 قدم', 'per_40'],
    ['45HC', null],
  ])('container %s → %s', (type, unit) => {
    expect(containerUnit(type)).toBe(unit);
  });
});

describe('M9 review fixes (request)', () => {
  it('a volume given for air is arithmetic, never an oversize piece', () => {
    const r = prepareRequest({ ...q1194, dimensions: [], volumeCbm: 3.5, grossWeight: 600 }, ctx);
    expect(r.handToPerson).toBeNull();
    expect(r.request?.pieces).toHaveLength(1);
  });

  it('a UN number or dangerous-goods words go to a person whatever the model said', () => {
    expect(prepareRequest({ ...q1194, isHazardous: 'unknown', unNumber: 'un3480' }, ctx).handToPerson).toBe(
      'Hazardous cargo (UN3480)',
    );
    expect(
      prepareRequest(q1194, { ...ctx, requestText: '3 pallets of lithium batteries, 420 kg' }).handToPerson,
    ).toBe('Possibly hazardous: “lithium” in the request');
    expect(
      prepareRequest(q1194, { ...ctx, requestText: 'spare parts, ready Thursday' }).handToPerson,
    ).toBeNull();
  });

  // B228: the dangerous goods a Dubai air desk sees every week, in English and Arabic, are caught by code
  // too, not only when the model flags them.
  it.each([
    ['20 cartons of perfume, 180 kg', 'perfume'],
    ['Eau de parfum samples', 'parfum'],
    ['fragrances and oud oil, 3 boxes', 'fragrances'],
    ['2 pallets car batteries', 'batteries'],
    ['one spare battery pack', 'battery'],
    ['aerosol cans (air freshener)', 'aerosol'],
    ['10 drums of paint', 'paint'],
    ['industrial paints, 400 kg', 'paints'],
    ['pharma shipment with dry ice', 'dry ice'],
    ['speaker magnets', 'magnets'],
    ['magnetised material, 1 box', 'magnetised'],
    ['compressed gas', 'compressed gas'],
    ['corrosive liquid', 'corrosive'],
    ['fireworks for the national day', 'fireworks'],
    ['explosives', 'explosives'],
    ['toxic samples', 'toxic'],
    ['radioactive source', 'radioactive'],
    ['HAZMAT shipment', 'HAZMAT'],
    ['IMDG cargo, 1 x 20GP', 'IMDG'],
    ['e-cigarettes and vapes', 'e-cigarettes'],
    ['power banks, 500 pcs', 'power banks'],
    ['UN-1266, 3 cartons', 'UN-1266'],
    ['شحنة عطور إلى الكويت', 'عطور'],
    ['بطاريات سيارات', 'بطاريات'],
    ['مواد خطرة', 'مواد خطرة'],
    ['بضائع خطرة، الفئة ٣', 'بضائع خطرة'],
    ['سائل قابل للاشتعال', 'قابل للاشتعال'],
  ])('dangerous-goods words: “%s” goes to a person (%s)', (text, word) => {
    expect(prepareRequest(q1194, { ...ctx, requestText: text }).handToPerson).toBe(
      `Possibly hazardous: “${word}” in the request`,
    );
  });

  it.each([
    'oil paintings, framed, 4 crates',
    'painted steel frames',
    'spare parts, ready Thursday',
    'magnetic resonance coil? no: auto parts, 310 kg',
    'Al Majid Trading: auto parts, 2 pallets',
  ])('ordinary cargo stays with the Pricing Officer: “%s”', (text) => {
    expect(prepareRequest(q1194, { ...ctx, requestText: text }).handToPerson).toBeNull();
  });

  // Review of B228: a negated word is not dangerous goods, a cylinder head is an auto part, quoted history
  // and the forwarder's own terms in an old reply are not the request, and the words an air desk writes.
  it.each([
    'General cargo, non-DG',
    'cosmetics (non-hazardous)',
    'non toxic toys, 2 cartons',
    'not dangerous goods, spare parts',
    'cylinder head and gaskets, 120 kg',
    'hydraulic cylinders for excavators',
    'Re: quote\nThanks, please go ahead.\n\nOn Mon, 26 Oct 2026 at 10:00, Kanzara Sales wrote:\n> Rates exclude DG, batteries and perfumes.',
  ])('not dangerous goods: “%s”', (text) => {
    expect(prepareRequest(q1194, { ...ctx, requestText: text }).handToPerson).toBeNull();
  });

  it.each([
    ['20 powerbanks', 'powerbanks'],
    ['e-cigs, 3 cartons', 'e-cigs'],
    ['eau de toilette testers', 'eau de toilette'],
    ['colognes and EDP', 'colognes'],
    ['3 boxes EDP 100 ml', 'EDP'],
    ['oud oil, 12 kg', 'oud oil'],
    ['body spray and deodorants', 'body spray'],
    ['nail polish samples', 'nail polish'],
    ['500 lighters', 'lighters'],
    ['hand sanitizer, 2 pallets', 'hand sanitizer'],
    ['Li-ion packs', 'Li-ion'],
    ['oxygen cylinders, empty', 'oxygen cylinders'],
    ['شحنة عطر', 'عطر'],
    ['مواد قابلة للإشتعال', 'قابلة للإشتعال'],
    ['مواد خطره', 'مواد خطره'],
    ['بخاخات معطرة', 'بخاخ'],
    ['دهانات صناعية', 'دهان'],
    ['طلاء للسيارات', 'طلاء'],
  ])('dangerous-goods words (review): “%s” goes to a person (%s)', (text, word) => {
    expect(prepareRequest(q1194, { ...ctx, requestText: text }).handToPerson).toBe(
      `Possibly hazardous: “${word}” in the request`,
    );
  });

  it('a negated word does not hide a real one later in the request', () => {
    expect(
      prepareRequest(q1194, { ...ctx, requestText: 'non-DG pallets plus 2 cartons of perfume' }).handToPerson,
    ).toBe('Possibly hazardous: “perfume” in the request');
  });

  it('sizes and weights of zero or less are asked for again', () => {
    const r = prepareRequest(
      { ...q1194, dimensions: [{ l: 0, w: 80, h: 100, unit: 'cm', qty: 3 }], grossWeight: -5 },
      ctx,
    );
    expect(r.request).toBeNull();
    expect(r.missing.map((m) => m.field)).toEqual(
      expect.arrayContaining(['total weight', 'dimensions of each piece']),
    );
  });
});

describe('special cargo goes to suppliers, not only to a person (B257)', () => {
  it.each([
    ['Hazardous cargo (UN1263)', 'dg'],
    ['Possibly hazardous: “paint” in the request', 'dg'],
    ['Temperature-controlled cargo', 'reefer'],
    ['Oversize piece (400 × 200 × 180 cm)', 'oog'],
    ['Special equipment (40FR): priced by a person', 'oog'],
    ['Project cargo: “heavy lift” in the request', 'project'],
    ['Destination priced by a person', null],
    ['Location not recognised: Narnia', null],
    ['This customer is always priced by a person', null],
  ])('%s → %s', (hand, kind) => {
    expect(specialCargoOf(hand)?.kind ?? null).toBe(kind);
  });

  it('a DG FCL request keeps its containers and says why', () => {
    const r = prepareRequest(
      {
        ...q1194,
        mode: 'sea_fcl',
        origin: 'Jebel Ali',
        destination: 'Rotterdam',
        dimensions: [],
        containers: [{ type: "20'", count: 2 }],
        unNumber: 'UN1263',
      },
      ctx,
    );
    expect(r.special).toEqual({ kind: 'dg', label: 'Hazardous cargo (UN1263)' });
    expect(r.request?.containers).toEqual([{ type: "20'", count: 2, unit: 'per_20' }]);
  });

  it('a reefer or flat rack is listed for suppliers, still handed over', () => {
    const r = prepareRequest(
      {
        ...q1194,
        mode: 'sea_fcl',
        origin: 'Jebel Ali',
        destination: 'Rotterdam',
        dimensions: [],
        containers: [{ type: '40FR', count: 1 }],
      },
      ctx,
    );
    expect(r.special?.kind).toBe('oog');
    expect(r.request?.containers).toEqual([{ type: '40FR', count: 1, unit: 'per_40' }]);
  });

  it('project words hand it over as project cargo', () => {
    const r = prepareRequest(q1194, { ...ctx, requestText: 'RFQ: heavy lift transformer, 1 piece' });
    expect(r.special?.kind).toBe('project');
  });

  it.each([
    ['Project cargo to Basra', 'Project cargo'],
    ['2 x OOG pieces', 'OOG'],
    ['breakbulk steel', 'breakbulk'],
    ['logbook and goggles', null],
  ])('project words: %j', (text, word) => {
    expect(projectWordIn(text)).toBe(word);
  });
});

describe('DG details read from the customer’s words (B257)', () => {
  it.each([
    ['Paint, UN 1263, Class 3, PG II', 'UN1263', '3', 'II'],
    ['UN1263 IMO 3 packing group 2', 'UN1263', '3', 'II'],
    ['dg class 2.1 aerosols UN-1950 PG: III', 'UN1950', '2.1', 'III'],
    ['flammable paint', null, null, null],
  ])('%j', (text, un, cls, pg) => {
    const d = dgDetailsIn(text);
    expect([d.unNumber.value, d.dgClass.value, d.packingGroup.value]).toEqual([un, cls, pg]);
  });

  it('keeps the words each came from, and falls back to the extraction’s UN number', () => {
    expect(dgDetailsIn('Class 3 paint').dgClass.source).toBe('Class 3');
    expect(dgDetailsIn('paint', 'un1263').unNumber).toEqual({ value: 'UN1263', source: null });
  });

  it('a 40ft class is not a DG class: only a digit after the word counts', () => {
    expect(dgDetailsIn('first class service, 40ft').dgClass.value).toBeNull();
  });
});

describe('what suppliers need before they can quote (B257)', () => {
  const base = {
    special: null,
    dg: null,
    readyDateGiven: true,
    incoterm: 'FOB',
    mode: 'sea_fcl' as const,
    grossKg: 18_000,
    hasDimensions: false,
  };
  it.each([
    ['all given', {}, []],
    ['no incoterm, no ready date', { incoterm: null, readyDateGiven: false }, ['ready date', 'incoterm']],
    ['FCL without a weight', { grossKg: null }, ['total weight']],
    [
      'DG without UN number or class',
      { special: { kind: 'dg' as const, label: 'Hazardous cargo' }, dg: dgDetailsIn('paint') },
      ['UN number', 'DG class'],
    ],
    [
      'DG with both',
      { special: { kind: 'dg' as const, label: 'Hazardous cargo' }, dg: dgDetailsIn('UN1263 class 3') },
      [],
    ],
    [
      'out of gauge without sizes',
      { special: { kind: 'oog' as const, label: 'x' } },
      ['dimensions of each piece'],
    ],
  ])('%s', (_l, over, fields) => {
    expect(supplierNeeds({ ...base, ...over }).map((m) => m.field)).toEqual(fields);
  });
});

describe('weekdayDate (B282)', () => {
  // 2026-11-12 is a Thursday.
  it.each([
    ['Sunday', '2026-11-15'],
    ['on sun', '2026-11-15'],
    ['this Thursday', '2026-11-19'],
    ['Fri.', '2026-11-13'],
    ['Sun 1 Nov', null],
    ['next week', null],
    ['asap', null],
    [null, null],
  ])('%s', (text, want) => {
    expect(weekdayDate(text, '2026-11-12')).toBe(want);
  });
});
