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
    expect(r.suppliers[0]!.reason).toBe('Preferred, covers NL, answered 100% of requests, cheapest 4 of 5 times');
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
    expect(r.facts.map((f) => f.label)).toEqual(['Mode', 'Packages', 'Gross weight', 'Dimensions', 'Service']);
    expect(r.ask[0]).toBe('Air freight per kg, with the weight break');
    expect(r.ask.some((a) => a.startsWith('Free days'))).toBe(false);
  });
});
