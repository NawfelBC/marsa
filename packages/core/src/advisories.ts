import { formatMoney } from './format';
import { convertMinor, type FxTable } from './freight/quote';
import { normalizeOrganizationName } from './names';

// Disruption Watch (M16, B263): a carrier's advisory (a new emergency surcharge, a port switch, a booking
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
  /** UN/LOCODEs the item applies to; empty for every port the carrier serves. */
  ports: string[];
  /** Empty for all cargo. */
  cargo: CargoKind[];
  /** YYYY-MM-DD, else the advisory's own. */
  effectiveDate: string | null;
  /** The advisory's line this item was read from. */
  source: string | null;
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
    case 'per_20':
      return n(isTwenty);
    case 'per_40':
      return n(isForty);
    case 'per_teu':
      return containers.length ? n(isTwenty) + 2 * n(isForty) : null;
    case 'per_bl':
    case 'per_shipment':
      return 1;
    default:
      return null;
  }
}

const day = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );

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
function applies(item: AdvisoryItem, codes: Array<string | null>, cargo: CargoKind[]): boolean {
  const ports = item.ports.length === 0 || codes.some((c) => c !== null && item.ports.includes(c));
  const kinds =
    item.cargo.length === 0 ||
    item.cargo.some((k) => (k === 'general' ? cargo.length === 0 : cargo.includes(k)));
  return ports && kinds;
}

/**
 * Who the advisory affects, and why (B263). Open quotes: sent, not accepted, still valid on the item's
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
      if (i.amountMinor === null || !i.currency || units === null) return null;
      const v = convertMinor(i.amountMinor * units, i.currency, ctx.currency, ctx.fx);
      if (v === null) return null;
      total += v;
    }
    return total;
  };
  for (const q of subjects.quotes) {
    if (q.status !== 'sent' || (q.validUntil !== null && q.validUntil < ctx.today)) continue;
    if (!q.carriers.some((c) => sameCarrier(c, advisory.carrierName))) continue;
    const items = advisory.items.filter((i) => {
      const from = effectiveOf(i);
      return (
        applies(i, [q.originCode, q.destinationCode, ...q.viaCodes], q.cargo) &&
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
        impactMinor: cost(items, q.containers),
      });
  }
  for (const s of subjects.shipments) {
    if (!sameCarrier(s.carrier, advisory.carrierName)) continue;
    const items = advisory.items.filter((i) => {
      const from = effectiveOf(i);
      if (!applies(i, [s.originCode, s.destinationCode], s.cargo)) return false;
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
        impactMinor: cost(items, s.containers),
      });
  }
  for (const o of subjects.offers) {
    if (!sameCarrier(o.supplierName, advisory.carrierName)) continue;
    if (o.validUntil !== null && o.validUntil < ctx.today) continue;
    const items = advisory.items.filter((i) => applies(i, [o.originCode, o.destinationCode, o.viaCode], []));
    if (items.length)
      out.push({
        subjectType: 'offer',
        subjectId: o.id,
        label: `${o.ref} (${o.supplierName})`,
        customerId: null,
        customerName: null,
        reasons: items.map((i) => itemLine(i, effectiveOf(i))),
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
