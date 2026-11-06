import { describe, expect, it } from 'vitest';
import {
  rankSuppliers,
  rateRequestFacts,
  supplierTypeOf,
  type SupplierCandidate,
  type SupplierNeed,
} from './suppliers';

const s = (id: string, over: Partial<SupplierCandidate> = {}): SupplierCandidate => ({
  id,
  name: id,
  type: 'agent',
  country: 'NL',
  tags: ['europe'],
  preferred: false,
  lanes: [],
  asked: 0,
  answered: 0,
  medianReplyHours: null,
  compared: 0,
  cheapest: 0,
  ...over,
});

const seaToRotterdam: SupplierNeed = {
  mode: 'sea_fcl',
  originCode: 'AEJEA',
  destinationCode: 'NLRTM',
  workCountry: 'NL',
  services: [],
};
const lane = { lane: 'Jebel Ali → Rotterdam' };

describe('supplier type from tags (B251)', () => {
  it.each([
    [['nvocc', 'europe'], 'partner_agent', 'nvocc'],
    [['trucker'], 'partner_agent', 'trucker'],
    [[], 'carrier', 'carrier'],
    [['europe'], 'partner_agent', 'agent'],
  ] as const)('%j (%s) is %s', (tags, kind, type) => {
    expect(supplierTypeOf(tags, kind)).toBe(type);
  });
});

describe('ranking suppliers for one request (02 §3.7 step 1, B251)', () => {
  it('a supplier with a contact set up for this leg ranks up, and the reason says so (B271)', () => {
    const r = rankSuppliers(
      [s('Generalist', { asked: 2, answered: 2 }), s('With a desk')],
      seaToRotterdam,
      4,
      lane,
      (c) => c.id === 'With a desk',
    );
    expect(r.suppliers.map((x) => x.name)).toEqual(['With a desk', 'Generalist']);
    expect(r.suppliers[0]!.reason).toBe('Has a contact for this leg; covers NL, no reply history yet');
    expect(r.suppliers[1]!.reason).toBe('Covers NL, answered 100% of requests');
  });

  it('the lane quoted before ranks first, with the history as its reason', () => {
    const r = rankSuppliers(
      [
        s('Covers only', { asked: 4, answered: 4, medianReplyHours: 2 }),
        s('Lane expert', {
          type: 'nvocc',
          country: 'AE',
          tags: [],
          lanes: [{ mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'NLRTM', count: 4 }],
          asked: 5,
          answered: 5,
          medianReplyHours: 3,
        }),
      ],
      seaToRotterdam,
      4,
      lane,
    );
    expect(r.suppliers.map((x) => x.name)).toEqual(['Lane expert', 'Covers only']);
    expect(r.suppliers[0]!.reason).toBe('Quoted Jebel Ali → Rotterdam sea 4 times, usually replies in 3 h');
    expect(r.suppliers[1]!.reason).toBe('Covers NL, usually replies in 2 h');
    expect(r.handToPerson).toBeNull();
  });

  it.each([
    ['an airline for a sea request', s('Air', { type: 'airline' })],
    ['a trucker for a sea request', s('Truck', { type: 'trucker' })],
    ['an agent elsewhere with no history', s('Kenya', { country: 'KE', tags: ['east_africa'] })],
    ['an agent without the service needed', s('No door', { tags: ['europe', 'customs'] })],
  ])('leaves out %s', (_l, c) => {
    const need = { ...seaToRotterdam, services: ['customs', 'door_delivery'] as const };
    expect(rankSuppliers([c, s('a'), s('b')], need, 5).suppliers.map((x) => x.name)).not.toContain(c.name);
  });

  it('a shipping line never asked on the lane is still a candidate, below those that know it', () => {
    const r = rankSuppliers(
      [
        s('Line', { type: 'carrier', country: 'AE', tags: [] }),
        s('Agent', { lanes: [{ mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'NLRTM', count: 1 }] }),
      ],
      seaToRotterdam,
      4,
      lane,
    );
    expect(r.suppliers.map((x) => x.name)).toEqual(['Agent', 'Line']);
    expect(r.suppliers[1]!.reason).toBe('Shipping line, not asked on this lane before, no reply history yet');
  });

  it('competitiveness and the preferred flag count, and the reason says so', () => {
    const r = rankSuppliers(
      [
        s('Dear', { asked: 6, answered: 6, compared: 5, cheapest: 0 }),
        s('Cheap', { asked: 6, answered: 6, compared: 5, cheapest: 4, preferred: true }),
      ],
      seaToRotterdam,
      2,
    );
    expect(r.suppliers[0]!.name).toBe('Cheap');
    expect(r.suppliers[0]!.reason).toBe(
      'Preferred, covers NL, answered 100% of requests, cheapest 4 of 5 times',
    );
  });

  it('at most the count; fewer than two hands it to a person', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => s(n));
    expect(rankSuppliers(many, seaToRotterdam, 4).suppliers).toHaveLength(4);
    expect(rankSuppliers([s('only')], seaToRotterdam, 4, lane).handToPerson).toBe(
      'Fewer than two suppliers set up for Jebel Ali → Rotterdam (NL)',
    );
  });

  it('mode tags override the type: an agent tagged sea only is not asked for air', () => {
    const need: SupplierNeed = { ...seaToRotterdam, mode: 'air', destinationCode: 'NLAMS' };
    const r = rankSuppliers([s('Sea only', { tags: ['europe', 'sea'] }), s('a'), s('b')], need, 5);
    expect(r.suppliers.map((x) => x.name)).toEqual(['a', 'b']);
  });
});

describe('what a rate request says (B252)', () => {
  it('a DG sea export: every fact in code’s words, and the all-in ask', () => {
    const r = rateRequestFacts({
      mode: 'sea_fcl',
      scope: 'port to port',
      incoterm: 'FOB',
      commodity: 'Paint',
      pieces: 40,
      packageType: 'drums',
      grossWeightKg: 18000,
      volumeCbm: null,
      dimensions: [],
      containers: [{ type: "20'", count: 2 }],
      dg: { unNumber: 'UN1263', dgClass: '3', packingGroup: 'II' },
      temperatureControlled: false,
      readyDay: 'Mon 9 Nov',
    });
    expect(r.facts).toEqual([
      { label: 'Mode', value: 'Sea freight, FCL' },
      { label: 'Equipment', value: "2 × 20'" },
      { label: 'Commodity', value: 'Paint' },
      { label: 'Packages', value: '40 drums' },
      { label: 'Gross weight', value: '18,000 kg' },
      { label: 'Dangerous goods', value: 'Class 3, UN1263, packing group II' },
      { label: 'Incoterm', value: 'FOB' },
      { label: 'Cargo ready', value: 'Mon 9 Nov' },
      { label: 'Service', value: 'Port to port' },
    ]);
    expect(r.ask).toContain('Free days at destination (before demurrage and detention)');
    expect(r.ask).toContain('Whether you accept this DG class on this routing');
  });

  it('air: per kg with the break, no free days', () => {
    const r = rateRequestFacts({
      mode: 'air',
      scope: 'port to port',
      incoterm: null,
      commodity: null,
      pieces: 3,
      packageType: null,
      grossWeightKg: 420,
      volumeCbm: null,
      dimensions: [{ l: 120, w: 80, h: 100, qty: 3 }],
      containers: [],
      dg: null,
      temperatureControlled: false,
      readyDay: null,
    });
    expect(r.facts.map((f) => f.label)).toEqual([
      'Mode',
      'Packages',
      'Gross weight',
      'Dimensions',
      'Service',
    ]);
    expect(r.ask[0]).toBe('Air freight per kg, with the weight break');
    expect(r.ask.some((a) => a.startsWith('Free days'))).toBe(false);
  });
});

describe('near lanes are about the work country (B251)', () => {
  it('an agent whose lanes all start at home is not "near" a Rotterdam delivery', () => {
    const r = rankSuppliers(
      [
        s('Riyadh', {
          country: 'SA',
          tags: ['ksa'],
          lanes: [{ mode: 'road', originCode: 'AEJEA', destinationCode: 'SARUH', count: 4 }],
        }),
        s('Maas', { lanes: [{ mode: 'road', originCode: 'NLRTM', destinationCode: 'NLAMS', count: 1 }] }),
        s('Hanse', { country: 'DE' }),
      ],
      { mode: 'road', originCode: 'AEJEA', destinationCode: 'NLRTM', workCountry: 'NL', services: [] },
      3,
    );
    expect(r.suppliers.map((x) => x.name)).toEqual(['Maas', 'Hanse']);
    expect(r.suppliers[0]!.reason).toBe('Quoted road to or from NL once, no reply history yet');
  });
});

describe('rate request facts for every mode and leg (B252, B260)', () => {
  const base = {
    mode: 'sea_lcl',
    scope: 'port to door' as const,
    incoterm: null,
    commodity: null,
    pieces: null,
    packageType: null,
    grossWeightKg: null,
    volumeCbm: 4.5,
    dimensions: [{ l: 120, w: 80, h: 100, qty: 2, unit: 'cm' }],
    containers: [],
    dg: { unNumber: null, dgClass: null, packingGroup: null },
    temperatureControlled: true,
    readyDay: null,
  };
  it('LCL: per W/M, volume, sizes, DG to be confirmed, temperature, door', () => {
    const r = rateRequestFacts(base);
    expect(r.facts.map((f) => f.value)).toEqual([
      'Sea freight, LCL',
      '4.5 cbm',
      '2 × 120×80×100 cm',
      'class to be confirmed, UN number to be confirmed',
      'Temperature-controlled',
      'Port to door',
    ]);
    expect(r.ask[0]).toBe('Base ocean freight per cbm / W/M');
  });
  it('road: per truck, no free days', () => {
    const r = rateRequestFacts({ ...base, mode: 'road', dg: null, temperatureControlled: false });
    expect(r.ask[0]).toBe('Trucking per truck');
    expect(r.ask[1]).toBe('Every surcharge by name');
  });
  it.each([
    ['origin', 'Pickup and export customs, per container or per shipment'],
    [
      'destination_clearance',
      'Customs clearance charges (duties and taxes are paid at cost, not part of this)',
    ],
    ['destination_delivery', 'Delivery from the port to the door, per shipment'],
  ] as const)('the %s leg asks only for its own price', (leg, first) => {
    expect(rateRequestFacts(base, leg).ask[0]).toBe(first);
  });
  it('an all-in bundle asks which legs are included', () => {
    expect(rateRequestFacts(base, 'bundle').ask.at(-1)).toBe(
      'Which legs your price includes (pickup, customs, freight, delivery)',
    );
  });
  it('an air delivery leg is from the airport', () => {
    expect(rateRequestFacts({ ...base, mode: 'air' }, 'destination_delivery').ask[0]).toBe(
      'Delivery from the airport to the door, per shipment',
    );
  });
});

describe('rate request facts in Arabic, for a supplier who writes in Arabic', () => {
  const dg = {
    mode: 'sea_fcl',
    scope: 'port to door' as const,
    incoterm: 'DAP',
    commodity: 'Paint',
    pieces: 40,
    packageType: '',
    grossWeightKg: 18000,
    volumeCbm: null,
    dimensions: [],
    containers: [{ type: '20GP', count: 2 }],
    dg: { unNumber: 'UN1263', dgClass: '3', packingGroup: 'II' },
    temperatureControlled: false,
    readyDay: 'Mon 9 Nov',
  };
  it('translates code’s words and keeps the customer’s values exactly', () => {
    const r = rateRequestFacts(dg, 'main', 'ar');
    expect(r.facts).toEqual([
      { label: 'نوع الشحن', value: 'شحن بحري، حاويات كاملة (FCL)' },
      { label: 'الحاويات', value: '2 × 20GP' },
      { label: 'البضاعة', value: 'Paint' },
      { label: 'عدد الطرود', value: '40 قطعة' },
      { label: 'الوزن الإجمالي', value: '18,000 كغ' },
      { label: 'بضائع خطرة', value: 'الفئة 3, UN1263, مجموعة التعبئة II' },
      { label: 'شرط التسليم (Incoterm)', value: 'DAP' },
      { label: 'جاهزية البضاعة', value: 'Mon 9 Nov' },
      { label: 'الخدمة', value: 'من الميناء إلى الباب' },
    ]);
    expect(r.ask).toHaveLength(7);
    expect(r.ask.at(-1)).toBe('هل تقبلون هذه الفئة من البضائع الخطرة على هذا المسار');
  });
  it('the same facts in English by default, the same count either way', () => {
    const en = rateRequestFacts(dg);
    expect(en.facts.map((f) => f.label)[0]).toBe('Mode');
    expect(en.facts.find((f) => f.label === 'Packages')?.value).toBe('40 pieces');
    expect(en.ask).toHaveLength(rateRequestFacts(dg, 'main', 'ar').ask.length);
  });
  it.each(['origin', 'destination_clearance', 'destination_delivery', 'bundle'] as const)(
    'the %s leg asks in Arabic as many items as in English',
    (leg) => {
      const ar = rateRequestFacts({ ...dg, mode: 'air', containers: [] }, leg, 'ar');
      const en = rateRequestFacts({ ...dg, mode: 'air', containers: [] }, leg);
      expect(ar.ask).toHaveLength(en.ask.length);
      expect(ar.ask.every((a) => /\p{Script=Arabic}/u.test(a))).toBe(true);
      expect(ar.facts.at(-1)?.value).toBe('من المطار إلى الباب');
    },
  );
});

describe('ranking reasons (B251)', () => {
  it('replies in minutes, and a supplier asked once', () => {
    const r = rankSuppliers(
      [
        s('Quick', {
          medianReplyHours: 0.25,
          lanes: [{ mode: 'sea_fcl', originCode: 'AEJEA', destinationCode: 'NLRTM', count: 1 }],
        }),
        s('b'),
      ],
      seaToRotterdam,
      2,
      lane,
    );
    expect(r.suppliers[0]!.reason).toBe('Quoted Jebel Ali → Rotterdam sea once, usually replies in 15 min');
  });
  it('an agent that only does trucking is not asked for door delivery and customs', () => {
    const need = { ...seaToRotterdam, services: ['customs', 'door_delivery'] as const };
    const r = rankSuppliers([s('Truck only', { tags: ['europe', 'trucking'] }), s('a'), s('b')], need, 5);
    expect(r.suppliers.map((x) => x.name)).toEqual(['a', 'b']);
  });
});
