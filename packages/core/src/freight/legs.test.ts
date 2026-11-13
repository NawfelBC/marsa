import { describe, expect, it } from 'vitest';
import { combineLegs, legPlanText, neededLegs, planLegs, type LegScope, type OwnTariffItem } from './legs';

const scope = (over: Partial<LegScope>): LegScope => ({
  mode: 'sea_fcl',
  direction: 'export',
  incoterm: null,
  serviceScope: 'port_to_port',
  ...over,
});

describe('the legs to quote (B260)', () => {
  it.each<[string, Partial<LegScope>, string[]]>([
    // B282: an exporter asking for a rate wants the freight too.
    ['export FOB', { incoterm: 'FOB' }, ['origin', 'main']],
    ['export CFR', { incoterm: 'CFR' }, ['origin', 'main']],
    [
      'export CFR to a door: still only what the seller pays',
      { incoterm: 'CFR', serviceScope: 'port_to_door' },
      ['origin', 'main'],
    ],
    [
      'export DAP to a door',
      { incoterm: 'DAP', serviceScope: 'port_to_door' },
      ['origin', 'main', 'destination_delivery'],
    ],
    ['export DAP to a port', { incoterm: 'DAP' }, ['origin', 'main']],
    [
      'export DDP door',
      { incoterm: 'DDP', serviceScope: 'door_to_door' },
      ['origin', 'main', 'destination_clearance', 'destination_delivery'],
    ],
    ['export EXW: the freight', { incoterm: 'EXW' }, ['main']],
    [
      'import EXW door to door',
      { direction: 'import', incoterm: 'EXW', serviceScope: 'door_to_door' },
      ['origin', 'main', 'destination_clearance', 'destination_delivery'],
    ],
    ['import FOB to a port', { direction: 'import', incoterm: 'FOB' }, ['main', 'destination_clearance']],
    [
      'import CIF door',
      { direction: 'import', incoterm: 'CIF', serviceScope: 'port_to_door' },
      ['destination_clearance', 'destination_delivery'],
    ],
    ['import DDP: nothing, the freight to be safe', { direction: 'import', incoterm: 'DDP' }, ['main']],
    ['no incoterm, port to port', {}, ['main']],
    [
      'no incoterm, door delivery',
      { serviceScope: 'port_to_door' },
      ['main', 'destination_clearance', 'destination_delivery'],
    ],
    ['no incoterm, door pickup', { serviceScope: 'door_to_port' }, ['origin', 'main']],
    [
      'an unknown term reads as none',
      { incoterm: 'XYZ', serviceScope: 'port_to_door' },
      ['main', 'destination_clearance', 'destination_delivery'],
    ],
  ])('%s', (_l, over, legs) => {
    expect(neededLegs(scope(over))).toEqual(legs);
  });
});

const own: OwnTariffItem[] = [
  {
    leg: 'origin',
    modes: ['sea_fcl'],
    label: 'Export clearance and trucking to the port',
    amountMinor: 85_000,
    currency: 'AED',
    basis: 'per_container',
  },
  {
    leg: 'destination_clearance',
    modes: [],
    label: 'Import clearance',
    amountMinor: 45_000,
    currency: 'AED',
    basis: 'per_shipment',
  },
  {
    leg: 'destination_delivery',
    modes: ['air'],
    label: 'Delivery in the UAE',
    amountMinor: 35_000,
    currency: 'AED',
    basis: 'per_shipment',
  },
];
const where = { originCountry: 'AE', destinationCountry: 'NL', homeCountry: 'AE', ownTariff: own };

describe('who prices each leg (B260)', () => {
  it('a truck door to door (B282): the trucker delivers; export customs and clearance stay legs', () => {
    const plan = planLegs({
      ...scope({ mode: 'road', serviceScope: 'door_to_door' }),
      originCountry: 'AE',
      destinationCountry: 'QA',
      homeCountry: 'AE',
      ownTariff: [],
    });
    expect(plan.legs.map((l) => [l.key, l.country, l.supplierTypes, l.covers])).toEqual([
      ['origin', 'AE', ['agent', 'customs_broker'], ['origin']],
      ['main', 'QA', ['trucker'], ['main', 'destination_delivery']],
      ['destination_clearance', 'QA', ['agent', 'customs_broker'], ['destination_clearance']],
    ]);
    // A person who leaves the main leg out still gets the delivery priced on its own.
    expect(
      planLegs(
        {
          ...scope({ mode: 'road', serviceScope: 'door_to_door' }),
          originCountry: 'AE',
          destinationCountry: 'QA',
          homeCountry: 'AE',
          ownTariff: [],
        },
        { legs: ['destination_delivery'] },
      ).legs.map((l) => l.key),
    ).toEqual(['destination_delivery']);
  });

  it('the DG export DAP door to Moerdijk: our own origin, sea freight to lines, delivery to an agent there', () => {
    const plan = planLegs({ ...scope({ incoterm: 'DAP', serviceScope: 'port_to_door' }), ...where });
    expect(plan.bundled).toBe(false);
    expect(plan.legs.map((l) => [l.key, l.source, l.country, l.supplierTypes])).toEqual([
      ['origin', 'own_tariff', 'AE', ['trucker', 'customs_broker', 'agent']],
      ['main', 'suppliers', 'NL', ['carrier', 'nvocc', 'agent']],
      ['destination_delivery', 'suppliers', 'NL', ['trucker', 'agent']],
    ]);
    expect(legPlanText(plan, 'sea_fcl', 'AE')).toBe(
      'You need: sea freight, delivery at destination. UAE pickup and export customs from your own tariff.',
    );
  });

  it('the air import EXW Shanghai to a Dubai door: all-in from an agent in China; clearance and delivery ours', () => {
    const plan = planLegs({
      ...scope({ mode: 'air', direction: 'import', incoterm: 'EXW', serviceScope: 'door_to_door' }),
      originCountry: 'CN',
      destinationCountry: 'AE',
      homeCountry: 'AE',
      ownTariff: own,
    });
    expect(plan.bundled).toBe(true);
    expect(plan.legs.map((l) => [l.key, l.source, l.covers])).toEqual([
      ['bundle', 'suppliers', ['origin', 'main']],
      ['destination_clearance', 'own_tariff', ['destination_clearance']],
      ['destination_delivery', 'own_tariff', ['destination_delivery']],
    ]);
    expect(legPlanText(plan, 'air', 'AE')).toBe(
      'You need: all-in from an agent (pickup and export customs, air freight). Clearance and UAE trucking from your own tariff.',
    );
  });

  it('the brief’s example: an import EXW to a door with no UAE trucking price asks a trucker', () => {
    const plan = planLegs(
      {
        ...scope({ direction: 'import', incoterm: 'EXW', serviceScope: 'door_to_door' }),
        originCountry: 'CN',
        destinationCountry: 'AE',
        homeCountry: 'AE',
        ownTariff: own,
      },
      { bundled: false },
    );
    expect(legPlanText(plan, 'sea_fcl', 'AE')).toBe(
      'You need: origin agent, sea freight, UAE trucking. Clearance from your own tariff.',
    );
  });

  it('a door delivery abroad with no incoterm is all-in from the agent there (as agents quote it)', () => {
    const plan = planLegs({ ...scope({ serviceScope: 'port_to_door' }), ...where, destinationCountry: 'KE' });
    expect(plan.legs.map((l) => [l.key, l.covers])).toEqual([
      ['bundle', ['main', 'destination_clearance', 'destination_delivery']],
    ]);
  });

  it('a person can split the bundle, drop a leg, or ask suppliers for a leg the company could do itself', () => {
    const base = { ...scope({ incoterm: 'DAP', serviceScope: 'port_to_door' }), ...where };
    expect(planLegs(base, { bundled: true }).legs.map((l) => l.key)).toEqual(['origin', 'bundle']);
    expect(planLegs(base, { legs: ['main'] }).legs.map((l) => l.key)).toEqual(['main']);
    expect(planLegs(base, { ownTariff: [] }).legs[0]).toMatchObject({ key: 'origin', source: 'suppliers' });
  });

  it('no own tariff for a leg: suppliers price it', () => {
    const plan = planLegs({ ...scope({ incoterm: 'FOB' }), ...where, ownTariff: [] });
    expect(plan.legs).toEqual([
      expect.objectContaining({
        key: 'origin',
        source: 'suppliers',
        supplierTypes: ['trucker', 'customs_broker', 'agent'],
      }),
      // B282: the exporter's freight is quoted too.
      expect.objectContaining({ key: 'main', source: 'suppliers' }),
    ]);
  });
});

describe('the combined price (B260)', () => {
  const plan = planLegs({ ...scope({ incoterm: 'DAP', serviceScope: 'port_to_door' }), ...where });
  it('every leg priced: the total', () => {
    expect(combineLegs(plan, { origin: 170_000, main: 1_359_683, destination_delivery: 310_000 })).toEqual({
      totalMinor: 1_839_683,
      missing: [],
    });
  });
  it('a leg without a price: no total, and which one', () => {
    expect(combineLegs(plan, { origin: 170_000, main: 1_359_683 })).toEqual({
      totalMinor: null,
      missing: ['destination_delivery'],
    });
  });
});

describe('leg words and edges (B260)', () => {
  const plan = (over: Partial<LegScope>, w = where) => planLegs({ ...scope(over), ...w });
  it('road: no bundle, trucking for the main leg', () => {
    const p = plan({ mode: 'road', serviceScope: 'door_to_door' }, { ...where, destinationCountry: 'SA' });
    expect(p.bundled).toBe(false);
    expect(p.legs.find((l) => l.key === 'main')!.supplierTypes).toEqual(['trucker']);
    expect(legPlanText(p, 'road', 'AE')).toContain('trucking');
  });
  it('an import with clearance and delivery abroad named for the destination', () => {
    const p = plan(
      { direction: 'export', incoterm: 'DDP', serviceScope: 'door_to_door' },
      { ...where, ownTariff: [] },
    );
    const text = legPlanText({ ...p, bundled: false }, 'sea_fcl', 'AE');
    expect(text).toContain('destination clearance');
  });
  it('nothing for suppliers: says so', () => {
    const p = planLegs({
      ...scope({ direction: 'import', incoterm: 'CIF', serviceScope: 'port_to_door' }),
      originCountry: 'CN',
      destinationCountry: 'AE',
      homeCountry: 'AE',
      ownTariff: [
        {
          leg: 'destination_clearance',
          modes: [],
          label: 'c',
          amountMinor: 1,
          currency: 'AED',
          basis: 'per_shipment',
        },
        {
          leg: 'destination_delivery',
          modes: [],
          label: 'd',
          amountMinor: 1,
          currency: 'AED',
          basis: 'per_shipment',
        },
      ],
    });
    expect(legPlanText(p, 'sea_fcl', 'AE')).toBe(
      'Nothing to ask suppliers. Clearance and UAE trucking from your own tariff.',
    );
  });
  it('a leg name a person sends that is not a leg is ignored', () => {
    const p = plan({}, where);
    expect(
      planLegs({ ...scope({}), ...where }, { legs: ['main', 'nonsense' as never] }).legs.map((l) => l.key),
    ).toEqual(['main']);
    expect(p.legs.map((l) => l.key)).toEqual(['main']);
  });
});
