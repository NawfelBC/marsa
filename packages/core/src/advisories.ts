import { formatMoney } from './format';
import { convertMinor, markupPercent, type FxTable, type QuoteOption } from './freight/quote';
import type { VatCategory } from './enums';
import { resolveLocation } from './locations';
import { normalizeOrganizationName } from './names';
import { countryCode } from './partners';

// Disruption Watch (M16, B264): a carrier's advisory (a new emergency surcharge, a port switch, a booking
// suspension, shorter free time) read into items by the AI with their source lines, then matched by code
// against the company's open quotes, active shipments and open supplier offers. Pure: who is affected,
// why, and the AED impact only where an amount and its basis allow it; nothing is guessed.

export const ADVISORY_CHANGES = [
  'surcharge',
  'port_change',
  'booking_suspension',
  'free_time_change',
  'schedule_change',
  'other',
] as const;
export type AdvisoryChange = (typeof ADVISORY_CHANGES)[number];

export const ADVISORY_BASES = [
  'per_container',
  'per_20',
  'per_40',
  'per_teu',
  'per_bl',
  'per_shipment',
  'unknown',
] as const;
export type AdvisoryBasis = (typeof ADVISORY_BASES)[number];

export type CargoKind = 'dg' | 'reefer' | 'oog' | 'general';

export interface AdvisoryItem {
  change: AdvisoryChange;
  /** In the carrier's words ("Emergency Operations Surcharge", "Jebel Ali calls replaced by Khor Fakkan"). */
  title: string;
  /** Minor units, null when the advisory gives no amount ("amount not stated"). */
  amountMinor: number | null;
  currency: string | null;
  basis: AdvisoryBasis;
  /** UN/LOCODEs (or two-letter countries) the item applies to; empty for every port the carrier serves. */
  ports: string[];
  /** Places the advisory names that code could not place ("Upper Gulf"): the item then matches nothing. */
  unplaced?: string[];
  /** Empty for all cargo. */
  cargo: CargoKind[];
  /** YYYY-MM-DD, else the advisory's own. */
  effectiveDate: string | null;
  /** The advisory's line this item was read from. */
  source: string | null;
  /**
   * A surcharge already charged that the advisory raises, lowers or withdraws ("EOS reduced to USD 150"):
   * named, never added as a new charge (its difference is a person's to work out).
   */
  adjusts?: boolean;
}

export interface Advisory {
  carrierName: string;
  /** YYYY-MM-DD. */
  advisoryDate: string | null;
  effectiveDate: string | null;
  items: AdvisoryItem[];
}

export interface QuoteForMatch {
  id: string;
  number: string;
  customerId: string | null;
  customerName: string | null;
  carriers: string[];
  originCode: string | null;
  destinationCode: string | null;
  viaCodes: string[];
  containers: Array<{ type: string; count: number }>;
  cargo: CargoKind[];
  /** YYYY-MM-DD. */
  validUntil: string | null;
  status: string;
  /** The labels of its options' lines: a surcharge already in the price does not touch it again. */
  lineLabels?: string[];
}

export interface ShipmentForMatch {
  id: string;
  ref: string;
  customerId: string | null;
  customerName: string | null;
  carrier: string | null;
  originCode: string | null;
  destinationCode: string | null;
  containers: Array<{ type: string; count: number }>;
  cargo: CargoKind[];
  /** YYYY-MM-DD: departure and arrival, planned or actual. */
  etd: string | null;
  eta: string | null;
  departed: boolean;
}

export interface OfferForMatch {
  id: string;
  ref: string;
  supplierName: string;
  quoteNumber: string | null;
  originCode: string | null;
  destinationCode: string | null;
  viaCode: string | null;
  containers: Array<{ type: string; count: number }>;
  validUntil: string | null;
}

export interface Impact {
  subjectType: 'quote' | 'shipment' | 'offer';
  subjectId: string;
  /** Q-1194, KCS-10318, RR-1002 (Meridian). */
  label: string;
  customerId: string | null;
  customerName: string | null;
  /** One line per item that applies ("Emergency Operations Surcharge USD 150 per 20ft from 2 Nov"). */
  reasons: string[];
  /** The advisory's items that apply, by index (the revised quote adds their surcharges). */
  items: number[];
  /** In the company currency, when every applying item has an amount and a basis code can count. */
  impactMinor: number | null;
}

/** "Meridian Container Line LLC" and "meridian container line" are one carrier. */
export function sameCarrier(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = normalizeOrganizationName(a);
  const y = normalizeOrganizationName(b);
  return x === y || (x.length >= 4 && (x.startsWith(`${y} `) || y.startsWith(`${x} `)));
}

const isTwenty = (type: string) => /^20/.test(type.replace(/[^0-9a-z]/gi, ''));
const isForty = (type: string) => /^4[05]/.test(type.replace(/[^0-9a-z]/gi, ''));

/** How many of the item's basis the subject has, or null when code cannot tell. */
export function unitsFor(
  basis: AdvisoryBasis,
  containers: Array<{ type: string; count: number }>,
): number | null {
  const n = (f: (t: string) => boolean) =>
    containers.filter((c) => f(c.type)).reduce((s, c) => s + c.count, 0);
  switch (basis) {
    case 'per_container':
      return containers.length ? containers.reduce((s, c) => s + c.count, 0) : null;
    // No container lines yet (a booking without its boxes): how many is not known, not none.
    case 'per_20':
      return containers.length ? n(isTwenty) : null;
    case 'per_40':
      return containers.length ? n(isForty) : null;
    case 'per_teu':
      return containers.length ? n(isTwenty) + 2 * n(isForty) : null;
    case 'per_bl':
    case 'per_shipment':
      return 1;
    default:
      return null;
  }
}

const day = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  // A date the advisory did not give as one is shown as written, never a crash.
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
};

function itemLine(item: AdvisoryItem, effective: string | null): string {
  const amount =
    item.amountMinor !== null && item.currency
      ? ` ${formatMoney(item.amountMinor, item.currency)}${item.basis !== 'unknown' ? ` ${BASIS_WORDS[item.basis]}` : ''}`
      : item.change === 'surcharge'
        ? ' (amount not stated)'
        : '';
  return `${item.title}${amount}${effective ? ` from ${day(effective)}` : ''}`;
}

const BASIS_WORDS: Record<AdvisoryBasis, string> = {
  per_container: 'per container',
  per_20: "per 20'",
  per_40: "per 40'",
  per_teu: 'per TEU',
  per_bl: 'per B/L',
  per_shipment: 'per shipment',
  unknown: '',
};

/** Whether an item applies to a subject on its ports and cargo. */
function applies(
  item: AdvisoryItem,
  codes: Array<string | null>,
  cargo: CargoKind[],
  containers: Array<{ type: string; count: number }> = [],
): boolean {
  if (item.ports.length === 0 && (item.unplaced?.length ?? 0) > 0) return false;
  // "USD 300 per 40'" does not touch a job of 20' boxes only.
  if (item.change === 'surcharge' && unitsFor(item.basis, containers) === 0) return false;
  const hit = (c: string) => item.ports.some((p) => (p.length === 2 ? c.startsWith(p) : c === p));
  const ports = item.ports.length === 0 || codes.some((c) => c !== null && hit(c));
  const kinds =
    item.cargo.length === 0 ||
    item.cargo.some((k) => (k === 'general' ? cargo.length === 0 : cargo.includes(k)));
  return ports && kinds;
}

/**
 * Who the advisory affects, and why (B264). Open quotes: sent, not accepted, still valid on the item's
 * effective date. Active shipments: not departed before it (a surcharge) or not arrived before it (a port
 * or schedule change). Open supplier offers: from that carrier, still valid then. The AED impact is the
 * sum of the applying items with an amount and a countable basis; with any one without, it is unknown.
 */
export function matchAdvisory(
  advisory: Advisory,
  subjects: { quotes: QuoteForMatch[]; shipments: ShipmentForMatch[]; offers: OfferForMatch[] },
  ctx: { fx: FxTable; currency: string; today: string },
): Impact[] {
  const out: Impact[] = [];
  const effectiveOf = (i: AdvisoryItem) => i.effectiveDate ?? advisory.effectiveDate ?? advisory.advisoryDate;
  const cost = (items: AdvisoryItem[], containers: Array<{ type: string; count: number }>) => {
    let total = 0;
    for (const i of items) {
      if (i.change !== 'surcharge') continue;
      const units = unitsFor(i.basis, containers);
      if (i.adjusts || i.amountMinor === null || !i.currency || units === null) return null;
      const v = convertMinor(i.amountMinor * units, i.currency, ctx.currency, ctx.fx);
      if (v === null) return null;
      total += v;
    }
    return total;
  };
  for (const q of subjects.quotes) {
    if (q.status !== 'sent' || (q.validUntil !== null && q.validUntil < ctx.today)) continue;
    if (!q.carriers.some((c) => sameCarrier(c, advisory.carrierName))) continue;
    const priced = (q.lineLabels ?? []).map((l) => l.toLowerCase());
    const items = advisory.items.filter((i) => {
      const from = effectiveOf(i);
      // A revision that already carries this surcharge is the customer's price with it.
      if (i.change === 'surcharge' && priced.some((l) => l.includes(i.title.toLowerCase()))) return false;
      return (
        applies(i, [q.originCode, q.destinationCode, ...q.viaCodes], q.cargo, q.containers) &&
        (from === null || q.validUntil === null || q.validUntil >= from)
      );
    });
    if (items.length)
      out.push({
        subjectType: 'quote',
        subjectId: q.id,
        label: q.number,
        customerId: q.customerId,
        customerName: q.customerName,
        reasons: items.map((i) => itemLine(i, effectiveOf(i))),
        items: items.map((i) => advisory.items.indexOf(i)),
        impactMinor: cost(items, q.containers),
      });
  }
  for (const s of subjects.shipments) {
    if (!sameCarrier(s.carrier, advisory.carrierName)) continue;
    const items = advisory.items.filter((i) => {
      const from = effectiveOf(i);
      if (!applies(i, [s.originCode, s.destinationCode], s.cargo, s.containers)) return false;
      if (from === null) return true;
      // A surcharge or suspension hits cargo not yet sailed; a port or schedule change, cargo not yet in.
      return i.change === 'surcharge' || i.change === 'booking_suspension'
        ? !s.departed && (s.etd === null || s.etd >= from)
        : s.eta === null || s.eta >= from;
    });
    if (items.length)
      out.push({
        subjectType: 'shipment',
        subjectId: s.id,
        label: s.ref,
        customerId: s.customerId,
        customerName: s.customerName,
        reasons: items.map((i) => itemLine(i, effectiveOf(i))),
        items: items.map((i) => advisory.items.indexOf(i)),
        impactMinor: cost(items, s.containers),
      });
  }
  for (const o of subjects.offers) {
    if (!sameCarrier(o.supplierName, advisory.carrierName)) continue;
    if (o.validUntil !== null && o.validUntil < ctx.today) continue;
    const items = advisory.items.filter((i) =>
      applies(i, [o.originCode, o.destinationCode, o.viaCode], [], o.containers),
    );
    if (items.length)
      out.push({
        subjectType: 'offer',
        subjectId: o.id,
        label: `${o.ref} (${o.supplierName})`,
        customerId: null,
        customerName: null,
        reasons: items.map((i) => itemLine(i, effectiveOf(i))),
        items: items.map((i) => advisory.items.indexOf(i)),
        impactMinor: cost(items, o.containers),
      });
  }
  return out;
}

/** "Meridian Container Line update: 3 open quotes, 2 shipments, 1 supplier offer affected". */
export function impactHeadline(carrier: string, impacts: Impact[]): string {
  const n = (t: Impact['subjectType']) => impacts.filter((i) => i.subjectType === t).length;
  const part = (count: number, one: string, many: string) =>
    count ? `${count} ${count === 1 ? one : many}` : null;
  const parts = [
    part(n('quote'), 'open quote', 'open quotes'),
    part(n('shipment'), 'shipment', 'shipments'),
    part(n('offer'), 'supplier offer', 'supplier offers'),
  ].filter(Boolean);
  return parts.length
    ? `${carrier} update: ${parts.join(', ')} affected`
    : `${carrier} update: nothing of yours affected`;
}

/**
 * The carrier's new surcharges as cost lines for a revised quote (B264), in the quote's currency: one per
 * item with an amount and a basis code can count; the rest are named in the notice, not priced.
 */
export function surchargeLines(
  advisory: Advisory,
  itemIndexes: number[],
  containers: Array<{ type: string; count: number }>,
  ctx: { fx: FxTable; currency: string; vatCategory: VatCategory },
): Array<{ code: string; label: string; basis: string; costMinor: number; vatCategory: VatCategory }> {
  return itemIndexes.flatMap((n) => {
    const i = advisory.items[n];
    if (!i || i.change !== 'surcharge' || i.adjusts || i.amountMinor === null || !i.currency) return [];
    const units = unitsFor(i.basis, containers);
    if (!units) return [];
    const cost = convertMinor(i.amountMinor * units, i.currency, ctx.currency, ctx.fx);
    if (cost === null) return [];
    const from = i.effectiveDate ?? advisory.effectiveDate;
    return [
      {
        code: 'SUR',
        label: `${i.title}${from ? ` from ${day(from)}` : ''}`,
        basis: `${units} × ${formatMoney(i.amountMinor, i.currency)} ${BASIS_WORDS[i.basis]}, ${advisory.carrierName}, at cost`,
        costMinor: cost,
        vatCategory: ctx.vatCategory,
      },
    ];
  });
}

/** An option with carrier surcharges passed on at cost (B264): sell equals cost, the margin is unchanged. */
export function withPassThrough(
  option: QuoteOption,
  lines: Array<{ code: string; label: string; basis: string; costMinor: number; vatCategory: VatCategory }>,
): QuoteOption {
  if (lines.length === 0) return option;
  const added = lines.reduce((s, l) => s + l.costMinor, 0);
  const costMinor = option.costMinor + added;
  return {
    ...option,
    lines: [...option.lines, ...lines.map((l) => ({ ...l, sellMinor: l.costMinor }))],
    costMinor,
    totalMinor: option.totalMinor + added,
    markupPercent: markupPercent(option.marginMinor, costMinor),
  };
}

// Sea regions carriers name in advisories, as the countries whose ports they cover.
const REGIONS: Array<[RegExp, string[]]> = [
  // The Upper Gulf is Kuwait and Iraq; the Red Sea, its ports (Jeddah, not Dammam on the Gulf).
  [/\bupper gulf\b/i, ['KW', 'IQ']],
  [/\b(arabian|persian)\s+gulf\b|\bgulf ports\b|\bgcc\b/i, ['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'IQ', 'IR']],
  [/\bred sea\b/i, ['SAJED', 'JOAQJ', 'DJJIB', 'SDPZU', 'EGSOK']],
  [/\bmiddle east\b/i, ['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'IQ', 'JO', 'LB']],
  [/\bindian subcontinent\b|\bisc\b/i, ['IN', 'PK', 'BD', 'LK']],
  [/\bnorth(ern)? europe\b/i, ['NL', 'BE', 'DE', 'GB', 'FR', 'DK', 'SE', 'NO', 'PL']],
];

/**
 * The ports an advisory names, as code knows them (B264): a port ("Jebel Ali" → AEJEA), a country ("UAE" →
 * AE) or a sea region (the Arabian Gulf → its countries). What code cannot place is kept as written.
 */
export function advisoryPlaces(words: string[]): { ports: string[]; unplaced: string[] } {
  const ports = new Set<string>();
  const unplaced: string[] = [];
  const official = /^(the )?(kingdom|state|sultanate|republic|emirate) of (the )?/i;
  for (const w of words) {
    // "Kingdom of Saudi Arabia (Dammam, Jubail)": the ports in brackets when code knows them.
    const bracket = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(w.trim());
    const inner = bracket
      ? bracket[2]!.split(/,|\band\b/).map((p) => resolveLocation(p.trim(), 'sea_fcl'))
      : [];
    if (inner.length && inner.every(Boolean)) {
      inner.forEach((p) => ports.add(p!));
      continue;
    }
    const text = (bracket ? bracket[1]! : w).trim().replace(official, '');
    if (!text || /^all( ports)?$/i.test(text)) continue;
    // A country first: "Bahrain" or "Kuwait" in an advisory means the whole country, not its main port.
    const country = countryCode(text.replace(/^(all )?(ports in |ports of )?/i, ''));
    const port = country ? null : resolveLocation(text, 'sea_fcl');
    const region = port || country ? null : REGIONS.find(([re]) => re.test(text))?.[1];
    if (country) ports.add(country);
    else if (port) ports.add(port);
    else if (region) region.forEach((c) => ports.add(c));
    else unplaced.push(text);
  }
  return { ports: [...ports], unplaced };
}

const ADVISORY_TITLE =
  /\b(customer|operational|operations|service|trade|market|network)\s+(advisory|notice|update)\b|\badvisory\b|\bsurcharge (notice|announcement)\b/i;
const ADVISORY_CHANGE =
  /\bsurcharge\b|\bport (omission|change|switch)\b|\bomi(t|ts|tted|tting|ssion)\b|\bsuspen(d|ds|ded|sion)\b|\bblank sailing|\bfree time\b|\bdetention\b|\bdemurrage\b|\bcontingency\b|\bemergency\b|\bdischarge\b|\bschedule change\b/i;

/**
 * Whether an email is a carrier's advisory for Disruption Watch (B264), by code: a carrier, supplier or
 * agent writing about a change, or anyone whose subject says "advisory" or "customer notice" and whose
 * text names a change. A rate reply never is (it answers our request).
 */
export function isAdvisoryEmail(input: {
  subject: string | null;
  body: string | null;
  senderKind: string | null;
}): boolean {
  const subject = input.subject ?? '';
  const text = `${subject}\n${(input.body ?? '').slice(0, 4000)}`;
  const change = ADVISORY_CHANGE.test(text);
  const fromCarrier = ['carrier', 'supplier', 'partner_agent'].includes(input.senderKind ?? '');
  return change && (ADVISORY_TITLE.test(subject) || (fromCarrier && ADVISORY_TITLE.test(text)));
}
