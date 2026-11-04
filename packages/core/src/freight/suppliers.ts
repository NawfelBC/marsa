import type { Mode } from '../enums';
import { REGIONS_OF_COUNTRY, SERVICE_TAGS, type ServiceTag } from './procurement';

// Who to ask for a price (02 §3.7 step 1, B251): the forwarder's own suppliers (shipping lines, airlines,
// NVOCCs, overseas agents, truckers), ranked for one request by what they have quoted before, how cheap
// they were, how fast and how often they answer. Each pick carries one plain reason a person can check.

export const SUPPLIER_TYPES = ['carrier', 'airline', 'nvocc', 'agent', 'trucker'] as const;
export type SupplierType = (typeof SUPPLIER_TYPES)[number];

export const SUPPLIER_TYPE_LABEL: Record<SupplierType, string> = {
  carrier: 'Shipping line',
  airline: 'Airline',
  nvocc: 'NVOCC',
  agent: 'Overseas agent',
  trucker: 'Trucker',
};

/** The modes a supplier type works in; an agent does all. */
const MODES_OF_TYPE: Record<SupplierType, Array<'air' | 'sea' | 'road'>> = {
  carrier: ['sea'],
  airline: ['air'],
  nvocc: ['sea'],
  agent: ['air', 'sea', 'road'],
  trucker: ['road'],
};

/** The supplier type stored as a tag on the organisation ("nvocc"), else an agent. */
export function supplierTypeOf(tags: readonly string[], kind?: string | null): SupplierType {
  const tagged = SUPPLIER_TYPES.find((t) => tags.includes(t));
  if (tagged) return tagged;
  return kind === 'carrier' ? 'carrier' : 'agent';
}

const modeFamily = (mode: Mode | string): 'air' | 'sea' | 'road' =>
  mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea';

export interface LaneHistory {
  mode: string;
  originCode: string | null;
  destinationCode: string | null;
  /** Prices seen on this lane: rate replies and rate memory. */
  count: number;
}

export interface SupplierCandidate {
  id: string;
  name: string;
  type: SupplierType;
  country: string | null;
  tags: string[];
  preferred: boolean;
  lanes: LaneHistory[];
  /** Requests sent to them, and how many they answered with a price or a "no". */
  asked: number;
  answered: number;
  /** Median hours from request to reply, null without history. */
  medianReplyHours: number | null;
  /** Requests where several offers were compared, and how often theirs was the cheapest. */
  compared: number;
  cheapest: number;
}

export interface SupplierNeed {
  mode: Mode;
  originCode: string | null;
  destinationCode: string;
  /** The country where the supplier's work is: destination for an export, origin for an import. */
  workCountry: string;
  services: readonly ServiceTag[];
}

export interface RankedSupplier extends SupplierCandidate {
  score: number;
  reason: string;
}

const sameMode = (a: string, b: string) => modeFamily(a) === modeFamily(b);
const country = (code: string | null) => (code ? code.slice(0, 2) : null);

/** A supplier fits the request: right mode for its type, and either its lane history or its coverage. */
function fit(c: SupplierCandidate, need: SupplierNeed) {
  const typeModes = MODES_OF_TYPE[c.type];
  const tagModes = (['air', 'sea', 'road'] as const).filter((m) => c.tags.includes(m));
  const modes = tagModes.length > 0 ? tagModes : typeModes;
  if (!modes.includes(modeFamily(need.mode))) return null;
  const exact = c.lanes
    .filter(
      (l) =>
        sameMode(l.mode, need.mode) &&
        l.destinationCode === need.destinationCode &&
        (need.originCode === null || l.originCode === need.originCode),
    )
    .reduce((s, l) => s + l.count, 0);
  // Near: the same mode to or from the country where this leg's work is (not any lane from home, which
  // every supplier of the company has).
  const near = c.lanes
    .filter(
      (l) =>
        sameMode(l.mode, need.mode) &&
        (country(l.destinationCode) === need.workCountry || country(l.originCode) === need.workCountry),
    )
    .reduce((s, l) => s + l.count, 0);
  const regions = REGIONS_OF_COUNTRY[need.workCountry] ?? [];
  const covers =
    c.country === need.workCountry ||
    c.tags.includes(need.workCountry) ||
    regions.some((r) => c.tags.includes(r));
  // Shipping lines, NVOCCs and airlines sell the lane, not a country: one never seen on it is still asked
  // only when nothing better exists (scored low). Agents and truckers must cover the country.
  const lineSeller = c.type === 'carrier' || c.type === 'nvocc' || c.type === 'airline';
  if (exact === 0 && near === 0 && !covers && !lineSeller) return null;
  const offered = c.tags.filter((t): t is ServiceTag => (SERVICE_TAGS as readonly string[]).includes(t));
  if (c.type === 'agent' && offered.length > 0 && !need.services.every((s) => offered.includes(s)))
    return null;
  return { exact, near: near - exact, covers };
}

const hoursText = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.round(h)} h`);

/**
 * The suppliers to ask, best first, at most `count`, each with its reason ("quoted Jebel Ali → Rotterdam
 * sea 4 times, usually replies in 3 h"). Fewer than two means a person sets suppliers up first.
 */
export function rankSuppliers(
  candidates: SupplierCandidate[],
  need: SupplierNeed,
  count: number,
  names: { lane: string } = { lane: `${need.originCode ?? ''} → ${need.destinationCode}` },
): { suppliers: RankedSupplier[]; handToPerson: string | null } {
  const ranked: RankedSupplier[] = [];
  for (const c of candidates) {
    const f = fit(c, need);
    if (!f) continue;
    const replyRate = c.asked > 0 ? c.answered / c.asked : null;
    const cheapShare = c.compared > 0 ? c.cheapest / c.compared : null;
    const score =
      Math.min(f.exact, 5) * 3 +
      Math.min(f.near, 5) +
      (f.covers ? 2 : 0) +
      (c.preferred ? 3 : 0) +
      (replyRate ?? 0.5) * 4 +
      (c.medianReplyHours === null ? 1 : Math.max(0, 2 - c.medianReplyHours / 6)) +
      (cheapShare ?? 0.2) * 3;
    ranked.push({ ...c, score, reason: reasonFor(c, f, need, names.lane, replyRate) });
  }
  ranked.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const suppliers = ranked.slice(0, count);
  return {
    suppliers,
    handToPerson:
      suppliers.length < 2 ? `Fewer than two suppliers set up for ${names.lane} (${need.workCountry})` : null,
  };
}

function reasonFor(
  c: SupplierCandidate,
  f: { exact: number; near: number; covers: boolean },
  need: SupplierNeed,
  lane: string,
  replyRate: number | null,
): string {
  const mode = modeFamily(need.mode);
  const what =
    f.exact > 0
      ? `quoted ${lane} ${mode} ${f.exact === 1 ? 'once' : `${f.exact} times`}`
      : f.near > 0
        ? `quoted ${mode} to or from ${need.workCountry} ${f.near === 1 ? 'once' : `${f.near} times`}`
        : f.covers
          ? `covers ${need.workCountry}`
          : `${SUPPLIER_TYPE_LABEL[c.type].toLowerCase()}, not asked on this lane before`;
  const speed =
    c.medianReplyHours !== null
      ? `usually replies in ${hoursText(c.medianReplyHours)}`
      : replyRate !== null
        ? `answered ${Math.round(replyRate * 100)}% of requests`
        : 'no reply history yet';
  const cheap = c.compared >= 2 && c.cheapest > 0 ? `, cheapest ${c.cheapest} of ${c.compared} times` : '';
  const pref = c.preferred ? 'Preferred, ' : '';
  const text = `${pref}${what}, ${speed}${cheap}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------- What a rate request says (B252) ----------

export interface RequestCargo {
  mode: string;
  scope: 'port to port' | 'port to door';
  incoterm: string | null;
  commodity: string | null;
  pieces: number | null;
  packageType: string | null;
  grossWeightKg: number | null;
  volumeCbm: number | null;
  dimensions: Array<{ l: number; w: number; h: number; unit?: string; qty: number }>;
  containers: Array<{ type: string; count: number }>;
  dg: { unNumber: string | null; dgClass: string | null; packingGroup: string | null } | null;
  temperatureControlled: boolean;
  /** "Mon 9 Nov", or null when the customer did not say. */
  readyDay: string | null;
}

const MODE_WORDS: Record<string, string> = {
  air: 'Air freight',
  sea_fcl: 'Sea freight, FCL',
  sea_lcl: 'Sea freight, LCL',
  road: 'Road freight',
};

const kg = (v: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(v)} kg`;

/**
 * Every cargo fact the supplier needs, in code's words, and the items the offer must show (the all-in
 * ask). The AI words the email around them; the number guard keeps it to these facts.
 */
export function rateRequestFacts(
  c: RequestCargo,
  leg: 'main' | 'bundle' | 'origin' | 'destination_clearance' | 'destination_delivery' = 'main',
): {
  facts: Array<{ label: string; value: string }>;
  ask: string[];
} {
  const facts: Array<{ label: string; value: string }> = [];
  facts.push({ label: 'Mode', value: MODE_WORDS[c.mode] ?? c.mode });
  if (c.containers.length)
    facts.push({ label: 'Equipment', value: c.containers.map((x) => `${x.count} × ${x.type}`).join(' + ') });
  if (c.commodity) facts.push({ label: 'Commodity', value: c.commodity });
  if (c.pieces !== null)
    facts.push({ label: 'Packages', value: `${c.pieces}${c.packageType ? ` ${c.packageType}` : ' pieces'}` });
  if (c.grossWeightKg !== null) facts.push({ label: 'Gross weight', value: kg(c.grossWeightKg) });
  if (c.volumeCbm !== null && c.volumeCbm > 0) facts.push({ label: 'Volume', value: `${c.volumeCbm} cbm` });
  if (c.dimensions.length)
    facts.push({
      label: 'Dimensions',
      value: c.dimensions.map((d) => `${d.qty} × ${d.l}×${d.w}×${d.h} ${d.unit ?? 'cm'}`).join(', '),
    });
  if (c.dg)
    facts.push({
      label: 'Dangerous goods',
      value: [
        c.dg.dgClass ? `Class ${c.dg.dgClass}` : 'class to be confirmed',
        c.dg.unNumber ?? 'UN number to be confirmed',
        c.dg.packingGroup ? `packing group ${c.dg.packingGroup}` : null,
      ]
        .filter(Boolean)
        .join(', '),
    });
  if (c.temperatureControlled) facts.push({ label: 'Temperature', value: 'Temperature-controlled' });
  if (c.incoterm) facts.push({ label: 'Incoterm', value: c.incoterm });
  if (c.readyDay) facts.push({ label: 'Cargo ready', value: c.readyDay });
  facts.push({ label: 'Service', value: c.scope === 'port to door' ? 'Port to door' : 'Port to port' });

  const sea = c.mode === 'sea_fcl' || c.mode === 'sea_lcl';
  // A leg other than the freight (B260): what that leg costs, nothing else.
  const legAsk: Record<string, string[]> = {
    origin: [
      'Pickup and export customs, per container or per shipment',
      'Any DG or waiting charges',
      'Currency and validity date',
    ],
    destination_clearance: [
      'Customs clearance charges (duties and taxes are paid at cost, not part of this)',
      'Currency and validity date',
    ],
    destination_delivery: [
      `Delivery from the ${c.mode === 'air' ? 'airport' : 'port'} to the door, per ${c.containers.length ? 'container' : 'shipment'}`,
      'Any DG, waiting or tail-lift charges',
      'Currency and validity date',
    ],
  };
  if (legAsk[leg]) return { facts, ask: legAsk[leg]! };
  const ask = [
    c.mode === 'sea_fcl'
      ? 'Base ocean freight per container'
      : c.mode === 'sea_lcl'
        ? 'Base ocean freight per cbm / W/M'
        : c.mode === 'air'
          ? 'Air freight per kg, with the weight break'
          : 'Trucking per truck',
    `Every surcharge by name${sea ? ' (BAF, emergency or war-risk, DG, others)' : c.mode === 'air' ? ' (fuel, security, DG, others)' : ''}`,
    'Local charges at both ends (THC, documents)',
    'Currency and validity date',
    'Transit time and routing, with any transshipment port',
    ...(sea ? ['Free days at destination (before demurrage and detention)'] : []),
    ...(c.dg ? ['Whether you accept this DG class on this routing'] : []),
    ...(leg === 'bundle' ? ['Which legs your price includes (pickup, customs, freight, delivery)'] : []),
  ];
  return { facts, ask };
}
