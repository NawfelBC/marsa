import type { Mode } from '../enums';
import type { SupplierType } from './suppliers';

// A job priced leg by leg (M15, B260): from the incoterm, which side our customer is on (exporter or
// importer) and whether the cargo is picked up or delivered at a door, which legs we must quote; then for
// each leg who prices it: the company's own tariff (a leg it does itself, at the fixed price in its
// settings), suppliers of the right type, or one "all-in from agent" request covering several legs.
// Pure: the Procurement Officer drafts the requests from it, and a person can change it before they go out.

export const LEGS = ['origin', 'main', 'destination_clearance', 'destination_delivery'] as const;
export type Leg = (typeof LEGS)[number];
/** A planned leg: one of the four, or `bundle` (all-in from an agent, covering several). */
export type LegKey = Leg | 'bundle';

export const LEG_LABEL: Record<Leg, string> = {
  origin: 'Origin pickup and export customs',
  main: 'Main freight',
  destination_clearance: 'Destination customs clearance',
  destination_delivery: 'Destination delivery',
};

const ORDER: Record<LegKey, number> = {
  origin: 0,
  bundle: 1,
  main: 1,
  destination_clearance: 2,
  destination_delivery: 3,
};

/** The legs the seller (an exporter) pays under each incoterm, and the buyer (an importer). */
const SELLER: Record<string, Leg[]> = {
  EXW: [],
  FCA: ['origin'],
  FAS: ['origin'],
  FOB: ['origin'],
  CFR: ['origin', 'main'],
  CIF: ['origin', 'main'],
  CPT: ['origin', 'main'],
  CIP: ['origin', 'main'],
  DAP: ['origin', 'main', 'destination_delivery'],
  DPU: ['origin', 'main', 'destination_delivery'],
  DDP: ['origin', 'main', 'destination_clearance', 'destination_delivery'],
};
const ALL: Leg[] = [...LEGS];

export interface LegScope {
  mode: Mode;
  /** Our customer exports (from the home country) or imports (into it); cross trade counts as import. */
  direction: 'export' | 'import' | 'cross_trade';
  incoterm: string | null;
  /** door_to_door, port_to_door, door_to_port, port_to_port, or unknown. */
  serviceScope: string | null;
}

const doorAtOrigin = (s: string | null) => s === 'door_to_door' || s === 'door_to_port';
const doorAtDestination = (s: string | null) => s === 'door_to_door' || s === 'port_to_door';

/**
 * The legs we must quote. With an incoterm, what our customer pays under it (the seller's legs for an
 * export, the buyer's for an import), a delivery leg only where the cargo goes to a door. Without one, the
 * main freight plus what the door words ask for (a door delivery includes its clearance, as agents quote it).
 */
export function neededLegs(s: LegScope): Leg[] {
  const term = s.incoterm?.toUpperCase().trim() ?? null;
  const seller = term ? SELLER[term] : undefined;
  let legs: Leg[];
  if (seller) {
    legs = s.direction === 'export' ? seller : ALL.filter((l) => !seller.includes(l));
    // Delivery to a door only when the cargo goes to one; a D-term to a port ends at the port.
    if (!doorAtDestination(s.serviceScope)) legs = legs.filter((l) => l !== 'destination_delivery');
    // An exporter asking a forwarder for a rate wants the freight priced, whatever the term says the buyer
    // pays: EXW gives the main freight; FOB or FCA give their origin work and the main freight (B282).
    if (s.direction === 'export' && !legs.includes('main')) legs = [...legs, 'main'];
    // Nothing left to quote (an import DDP): the freight, to be safe.
    if (legs.length === 0) legs = ['main'];
  } else {
    legs = ['main'];
    if (doorAtOrigin(s.serviceScope)) legs.unshift('origin');
    if (doorAtDestination(s.serviceScope)) legs.push('destination_clearance', 'destination_delivery');
  }
  return ALL.filter((l) => legs.includes(l));
}

export interface OwnTariffItem {
  leg: 'origin' | 'destination_clearance' | 'destination_delivery';
  /** The modes it applies to; empty for all. */
  modes: Mode[];
  label: string;
  amountMinor: number;
  currency: string;
  basis: 'per_shipment' | 'per_container' | 'per_kg';
  vatCategory?: 'standard' | 'zero' | 'exempt' | 'out_of_scope';
}

export interface PlannedLeg {
  key: LegKey;
  /** The legs it prices: itself, or several for a bundle. */
  covers: Leg[];
  /** Where the work is: the home country, or the overseas one. */
  country: string;
  source: 'suppliers' | 'own_tariff';
  /** Who is asked, for `suppliers`. */
  supplierTypes: SupplierType[];
  /** The company's price, for `own_tariff`. */
  own: OwnTariffItem | null;
}

export interface LegPlan {
  legs: PlannedLeg[];
  /** One request to overseas agents for the main freight and their legs (B260). */
  bundled: boolean;
}

/** What a person can change before the requests go out. */
export interface LegPlanChoice {
  /** The legs to price; a needed leg left out is not quoted. */
  legs?: Leg[];
  /** Legs priced from the company's own tariff (only those with a price there). */
  ownTariff?: Leg[];
  /** All-in from an agent: on or off. */
  bundled?: boolean;
}

const MAIN_TYPES: Record<'air' | 'sea' | 'road', SupplierType[]> = {
  air: ['airline', 'agent'],
  sea: ['carrier', 'nvocc', 'agent'],
  road: ['trucker'],
};

/**
 * Who prices each leg. A leg in the home country uses the company's own tariff when it has a price for
 * it, else local suppliers (truckers for delivery, agents for customs); an overseas leg goes to agents
 * there; the main freight to shipping lines, NVOCCs or airlines (and agents). "All-in from agent" folds
 * the main freight and the overseas legs into one request to agents: the default for air, and for door
 * work abroad when no incoterm was given, which is how agents usually quote it.
 */
export function planLegs(
  input: LegScope & {
    originCountry: string;
    destinationCountry: string;
    homeCountry: string;
    ownTariff: OwnTariffItem[];
  },
  choice: LegPlanChoice = {},
): LegPlan {
  const family = input.mode === 'air' ? 'air' : input.mode === 'road' ? 'road' : 'sea';
  const asked = (choice.legs ?? neededLegs(input)).filter((l) => (LEGS as readonly string[]).includes(l));
  // B282: a truck goes door to door: the trucker of the main leg does the delivery, so it is not a leg of
  // its own (asked of someone else it took every trucker and left the truck itself unpriced). The origin
  // leg of a road job is its export customs.
  const truckDelivers = family === 'road' && asked.includes('main');
  const needed = truckDelivers ? asked.filter((l) => l !== 'destination_delivery') : asked;
  const countryOf = (leg: Leg) =>
    leg === 'origin'
      ? input.originCountry
      : leg === 'main'
        ? input.direction === 'export'
          ? input.destinationCountry
          : input.originCountry
        : input.destinationCountry;
  const home = (leg: Leg) => leg !== 'main' && countryOf(leg) === input.homeCountry;
  const ownFor = (leg: Leg) =>
    input.ownTariff.find(
      (t) => t.leg === leg && (t.modes.length === 0 || t.modes.includes(input.mode)) && t.amountMinor > 0,
    ) ?? null;
  const overseas = needed.filter((l) => l !== 'main' && !home(l));
  const canBundle = needed.includes('main') && overseas.length > 0 && family !== 'road';
  const bundled =
    canBundle && (choice.bundled ?? (family === 'air' || (input.incoterm === null && overseas.length > 0)));
  const legs: PlannedLeg[] = [];
  if (bundled)
    legs.push({
      key: 'bundle',
      covers: needed.filter((l) => l === 'main' || overseas.includes(l)),
      country: countryOf(overseas[0]!),
      source: 'suppliers',
      supplierTypes: ['agent'],
      own: null,
    });
  for (const leg of needed) {
    if (bundled && (leg === 'main' || overseas.includes(leg))) continue;
    const own = leg !== 'main' ? ownFor(leg) : null;
    const useOwn = own !== null && (choice.ownTariff ? choice.ownTariff.includes(leg) : home(leg));
    legs.push({
      key: leg,
      covers:
        leg === 'main' && truckDelivers && asked.includes('destination_delivery')
          ? ['main', 'destination_delivery']
          : [leg],
      country: countryOf(leg),
      source: useOwn ? 'own_tariff' : 'suppliers',
      // Customs brokers for the legs with customs in them (B271): export customs at the origin, import
      // clearance at the destination.
      supplierTypes:
        leg === 'main'
          ? MAIN_TYPES[family]
          : leg === 'destination_delivery'
            ? ['trucker', 'agent']
            : leg === 'origin' && home(leg) && family !== 'road'
              ? ['trucker', 'customs_broker', 'agent']
              : ['agent', 'customs_broker'],
      own: useOwn ? own : null,
    });
  }
  legs.sort((a, b) => ORDER[a.key] - ORDER[b.key]);
  return { legs, bundled };
}

const MAIN_WORD: Record<'air' | 'sea' | 'road', string> = {
  air: 'air freight',
  sea: 'sea freight',
  road: 'trucking',
};

/** One leg in a few words: "origin agent", "sea freight", "UAE trucking", "clearance". */
export function legWords(leg: PlannedLeg, mode: Mode, homeCountry: string, homeName = 'UAE'): string {
  const family = mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea';
  const local = leg.country === homeCountry;
  switch (leg.key) {
    case 'bundle':
      return `all-in from an agent (${leg.covers.map((l) => (l === 'main' ? MAIN_WORD[family] : LEG_WORD[l])).join(', ')})`;
    case 'main':
      return MAIN_WORD[family];
    case 'origin':
      return local ? `${homeName} pickup and export customs` : 'origin agent';
    case 'destination_clearance':
      return local ? 'clearance' : 'destination clearance';
    case 'destination_delivery':
      return local ? `${homeName} trucking` : 'delivery at destination';
  }
}

const LEG_WORD: Record<Leg, string> = {
  origin: 'pickup and export customs',
  main: 'freight',
  destination_clearance: 'clearance',
  destination_delivery: 'delivery',
};

/** "You need: origin agent, sea freight, UAE trucking. Clearance from your own tariff." */
export function legPlanText(plan: LegPlan, mode: Mode, homeCountry: string, homeName = 'UAE'): string {
  const asked = plan.legs
    .filter((l) => l.source === 'suppliers')
    .map((l) => legWords(l, mode, homeCountry, homeName));
  const own = plan.legs
    .filter((l) => l.source === 'own_tariff')
    .map((l) => legWords(l, mode, homeCountry, homeName));
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const join = (xs: string[]) =>
    xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
  const parts = [asked.length ? `You need: ${asked.join(', ')}.` : 'Nothing to ask suppliers.'];
  if (own.length) parts.push(`${cap(join(own))} from your own tariff.`);
  return parts.join(' ');
}

/**
 * The job's price from the best offer of each leg (B260): the combined total, or null with the legs
 * still without a price. Own-tariff legs are already costed by the caller and passed as their amounts.
 */
export function combineLegs(
  plan: LegPlan,
  best: Partial<Record<LegKey, number | null>>,
): { totalMinor: number | null; missing: LegKey[] } {
  let total = 0;
  const missing: LegKey[] = [];
  for (const leg of plan.legs) {
    const v = best[leg.key];
    if (v === null || v === undefined) missing.push(leg.key);
    else total += v;
  }
  return { totalMinor: missing.length ? null : total, missing };
}
