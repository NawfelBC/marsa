import type { ChaseClock } from '../chases';
import { formatMoney } from '../format';
import { addBusinessHours } from './procurement';
import { convertMinor, type FxTable } from './quote';

// A supplier's offer on one footing (02 §3.7 steps 5–6, B252): the AI reads the words and points at them,
// code turns them into amounts, an all-in total in the company's currency, the flags a pricing manager
// would raise (something left out, a validity too short, the east-coast detour, a war-risk surcharge, a
// price far from the others) and one recommendation with its reason. Nothing here guesses a number: an
// item a supplier did not state is "not stated", and an offer that cannot be totalled is not ranked.

export const OFFER_LINE_KINDS = [
  'freight',
  'surcharge',
  'origin_charge',
  'destination_charge',
  'other',
] as const;
export type OfferLineKind = (typeof OFFER_LINE_KINDS)[number];
export const OFFER_BASES = [
  'per_shipment',
  'per_container',
  'per_kg',
  'per_cbm',
  'per_wm',
  'per_bl',
  'unknown',
] as const;
export type OfferBasis = (typeof OFFER_BASES)[number];

/** A value with the exact words it came from; `value: null` is "not stated". */
export interface Stated<T> {
  value: T | null;
  source: string | null;
}

export interface OfferLine {
  kind: OfferLineKind;
  name: string;
  amountMinor: number;
  currency: string;
  basis: OfferBasis;
  /** The supplier's words for this amount. */
  source: string | null;
  /** A per-container price for one size only ("USD 1,200 per 20'"), read by code from those words. */
  size?: ContainerSize | null;
}

export type ContainerSize = '20' | '40';

/** "20'", "20ft", "20GP", "1x40HC", "per 40' HQ": the one size a line prices, else null. */
export function containerSizeIn(text: string | null | undefined): ContainerSize | null {
  if (!text) return null;
  const unit = String.raw`\s*(?:'|’|′|-?\s*(?:ft|foot|feet)\b|(?:gp|dv|dc|st|rf|ot|fr|hc|hq)\b)`;
  const twenty = new RegExp(String.raw`\b20` + unit, 'i').test(text);
  const forty = new RegExp(String.raw`\b4[05]` + unit, 'i').test(text);
  return twenty === forty ? null : twenty ? '20' : '40';
}

/** How many 20' and 40' (or 45') containers the shipment has. */
export function containerSizes(
  containers: Array<{ type: string; count: number }>,
): Record<ContainerSize, number> {
  const out: Record<ContainerSize, number> = { '20': 0, '40': 0 };
  for (const c of containers) {
    const size = containerSizeIn(c.type);
    if (size) out[size] += c.count;
  }
  return out;
}

export interface Offer {
  lines: OfferLine[];
  currency: string | null;
  /** YYYY-MM-DD. */
  validUntil: Stated<string>;
  transitDays: Stated<number>;
  /** Transshipment or discharge port in the supplier's words, and its UN/LOCODE when code knows it. */
  via: Stated<string> & { code: string | null };
  /** A trucking leg in the routing ("Khor Fakkan → Jebel Ali by truck"). */
  truckingLeg: Stated<string>;
  /** Days before demurrage or detention start. */
  freeDays: Stated<number>;
  /** The supplier said local charges are in the price ("all-in incl. THC"). */
  localChargesIncluded: boolean;
  conditions: string[];
  exclusions: string[];
}

export type OfferFlagCode =
  | 'missing_freight'
  | 'missing_local_charges'
  | 'missing_validity'
  | 'missing_transit'
  | 'missing_free_days'
  | 'unclear_basis'
  | 'expires_before_ready'
  | 'short_validity'
  | 'east_coast_routing'
  | 'disruption_surcharge'
  | 'cheap_outlier'
  | 'expensive_outlier'
  | 'far_from_memory'
  | 'no_exchange_rate';

export interface OfferFlag {
  code: OfferFlagCode;
  /** `crit`: cannot be used as it is; `warn`: check before quoting; `info`: worth knowing. */
  level: 'crit' | 'warn' | 'info';
  text: string;
}

export interface OfferToCompare {
  id: string;
  supplierName: string;
  offer: Offer;
  receivedAt: Date;
}

export interface CompareContext {
  fx: FxTable;
  /** The company's currency, AED for the demo. */
  currency: string;
  mode: string;
  chargeableKg: number;
  volumeCbm: number;
  containers: number;
  /** 20' and 40' counts, so a per-size line counts its own size. */
  sizes?: Record<ContainerSize, number>;
  /** YYYY-MM-DD: the cargo's ready date, and the date our quote must stay valid to. */
  readyDate: string;
  quoteValidUntil: string;
  /**
   * The lane's last freight price in rate memory before this request, in the company currency (base
   * freight for the shipment, no surcharges or local charges), when there is one.
   */
  memoryMinor?: number | null;
  /**
   * The leg the offers price (B260). The main freight (or an all-in bundle) is checked for freight, local
   * charges, transit and free days; a pickup, clearance or delivery leg only for its own amounts.
   */
  leg?: 'main' | 'bundle' | 'origin' | 'destination_clearance' | 'destination_delivery';
}

export interface ComparedOffer extends OfferToCompare {
  /** All-in in the company currency, null when it cannot be totalled. */
  allInMinor: number | null;
  freightMinor: number;
  surchargesMinor: number;
  localMinor: number;
  flags: OfferFlag[];
}

const EAST_COAST = new Set(['AEFJR', 'AEKLF']);
const EAST_COAST_WORDS = /khor\s*fakk?an|khorfakkan|fujairah|\bkfk\b|\bfjr\b|east\s*coast/i;
const TRUCKING_WORDS = /truck|haulage|land\s*bridge|inland|road\s*transfer|on-?carriage/i;
// Emergency, war-risk and other disruption surcharges carriers have been adding since the Gulf closures.
const DISRUPTION_WORDS =
  /emergency|war|conflict|contingency|crisis|hormuz|red\s*sea|suez|disruption|operational\s*recovery|risk\s*surcharge|\b(ERS|ECS|EBS|WRS|EOS|ECRS)\b/i;

/** How many of the basis the shipment has; `null` when the shipment does not say (a per-kg line, no kg). */
export function basisQuantity(
  basis: OfferBasis,
  q: {
    chargeableKg: number;
    volumeCbm: number;
    containers: number;
    sizes?: Record<ContainerSize, number>;
  },
  size?: ContainerSize | null,
): number | null {
  switch (basis) {
    case 'per_kg':
      return q.chargeableKg > 0 ? q.chargeableKg : null;
    case 'per_cbm':
      return q.volumeCbm > 0 ? q.volumeCbm : null;
    case 'per_wm':
      // Weight or measure, whichever is more: a tonne counts as a cubic metre.
      return q.volumeCbm > 0 || q.chargeableKg > 0 ? Math.max(q.volumeCbm, q.chargeableKg / 1000) : null;
    case 'per_container':
      // "USD 1,200 per 20'" counts the 20' only, on a job with 20' and 40' both.
      if (size && q.sizes && q.sizes['20'] + q.sizes['40'] > 0) return q.sizes[size];
      return q.containers > 0 ? q.containers : null;
    default:
      return 1;
  }
}

/** Whether the routing goes through Fujairah or Khor Fakkan, or has a trucking leg. */
export function eastCoastRouting(o: Offer): string | null {
  if (o.via.code && EAST_COAST.has(o.via.code)) return o.via.value ?? o.via.code;
  if (o.via.value && EAST_COAST_WORDS.test(o.via.value)) return o.via.value;
  if (o.truckingLeg.value) return o.truckingLeg.value;
  const line = o.lines.find(
    (l) => EAST_COAST_WORDS.test(l.name) || (l.kind !== 'freight' && TRUCKING_WORDS.test(l.name)),
  );
  return line ? line.name : null;
}

export const isDisruptionSurcharge = (name: string) => DISRUPTION_WORDS.test(name);

/** Sums an offer in the company currency, by part. A line in a currency without a rate stops the sum. */
function totals(o: Offer, ctx: CompareContext) {
  let freight = 0;
  let surcharges = 0;
  let local = 0;
  const missingFx = new Set<string>();
  let unquantified = false;
  for (const l of o.lines) {
    const qty = basisQuantity(l.basis, ctx, l.size);
    if (qty === null) {
      unquantified = true;
      continue;
    }
    const v = convertMinor(Math.round(l.amountMinor * qty), l.currency, ctx.currency, ctx.fx);
    if (v === null) {
      missingFx.add(l.currency);
      continue;
    }
    if (l.kind === 'freight') freight += v;
    else if (l.kind === 'origin_charge' || l.kind === 'destination_charge') local += v;
    else surcharges += v;
  }
  return { freight, surcharges, local, missingFx: [...missingFx], unquantified };
}

const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/** The flags of one offer that do not depend on the others. */
export function offerFlags(o: Offer, ctx: CompareContext): OfferFlag[] {
  const flags: OfferFlag[] = [];
  const sea = ctx.mode === 'sea_fcl' || ctx.mode === 'sea_lcl';
  const freightLeg = ctx.leg === undefined || ctx.leg === 'main' || ctx.leg === 'bundle';
  if (freightLeg && !o.lines.some((l) => l.kind === 'freight'))
    flags.push({ code: 'missing_freight', level: 'crit', text: 'No base freight stated' });
  // An all-in from an agent was asked for every charge: no "local charges" gap to flag.
  if (
    freightLeg &&
    ctx.leg !== 'bundle' &&
    !o.localChargesIncluded &&
    !o.lines.some((l) => l.kind === 'origin_charge' || l.kind === 'destination_charge')
  )
    flags.push({
      code: 'missing_local_charges',
      level: 'warn',
      text: 'No local charges stated (THC, documents)',
    });
  if (o.lines.some((l) => l.basis === 'unknown'))
    flags.push({
      code: 'unclear_basis',
      level: 'warn',
      text: 'A charge without a basis: counted once',
    });
  if (o.validUntil.value === null)
    flags.push({ code: 'missing_validity', level: 'warn', text: 'Validity not stated' });
  else if (o.validUntil.value < ctx.readyDate)
    flags.push({
      code: 'expires_before_ready',
      level: 'crit',
      text: `Valid to ${dayMonth(o.validUntil.value)}, before the cargo is ready (${dayMonth(ctx.readyDate)})`,
    });
  else if (o.validUntil.value < ctx.quoteValidUntil)
    flags.push({
      code: 'short_validity',
      level: 'warn',
      text: `Valid only to ${dayMonth(o.validUntil.value)}: our quote can't be valid longer`,
    });
  if (freightLeg && o.transitDays.value === null)
    flags.push({ code: 'missing_transit', level: 'info', text: 'Transit time not stated' });
  if (freightLeg && sea && o.freeDays.value === null)
    flags.push({ code: 'missing_free_days', level: 'info', text: 'Free days not stated' });
  // A trucking line on a pickup or delivery leg is the leg itself, not a detour.
  const east = freightLeg ? eastCoastRouting(o) : null;
  if (east)
    flags.push({
      code: 'east_coast_routing',
      level: 'warn',
      text: `Routed via the east coast with a trucking leg (${east})`,
    });
  const disruption = o.lines.filter((l) => l.kind === 'surcharge' && isDisruptionSurcharge(l.name));
  if (disruption.length)
    flags.push({
      code: 'disruption_surcharge',
      level: 'warn',
      text: `Disruption surcharge: ${disruption.map((l) => `${l.name} ${formatMoney(l.amountMinor, l.currency)}`).join(', ')}`,
    });
  return flags;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * Every offer totalled and flagged, best first, and the one to recommend: the cheapest complete offer
 * usable on the ready date (a faster one on a tie). An incomplete offer that is cheaper is named in the
 * reason, so the person sees what the recommendation passed over.
 */
export function compareOffers(
  offers: OfferToCompare[],
  ctx: CompareContext,
): { rows: ComparedOffer[]; recommendedId: string | null; reason: string | null } {
  const rows: ComparedOffer[] = offers.map((o) => {
    const t = totals(o.offer, ctx);
    const flags = offerFlags(o.offer, ctx);
    if (t.missingFx.length)
      flags.push({
        code: 'no_exchange_rate',
        level: 'crit',
        text: `No exchange rate for ${t.missingFx.join(', ')}: add it in Settings › Invoices`,
      });
    const usable = t.missingFx.length === 0 && !t.unquantified && o.offer.lines.length > 0;
    return {
      ...o,
      allInMinor: usable ? t.freight + t.surcharges + t.local : null,
      freightMinor: t.freight,
      surchargesMinor: t.surcharges,
      localMinor: t.local,
      flags,
    };
  });
  // Outliers: against the median of every priced offer (three or more, so one odd price cannot make a
  // normal one look odd) and against rate memory, 30% either way.
  const priced = rows.filter((r) => r.allInMinor !== null);
  const m = priced.length >= 3 ? median(priced.map((x) => x.allInMinor!)) : null;
  for (const r of priced) {
    if (m !== null) {
      if (r.allInMinor! < m * 0.7)
        r.flags.push({
          code: 'cheap_outlier',
          level: 'warn',
          text: `Much cheaper than the others (median ${formatMoney(Math.round(m), ctx.currency)}): check what it leaves out`,
        });
      else if (r.allInMinor! > m * 1.3)
        r.flags.push({
          code: 'expensive_outlier',
          level: 'info',
          text: `Much dearer than the others (median ${formatMoney(Math.round(m), ctx.currency)})`,
        });
    }
    // Freight against freight: rate memory keeps the base price, not the surcharges or local charges.
    if (
      ctx.memoryMinor &&
      r.freightMinor > 0 &&
      Math.abs(r.freightMinor - ctx.memoryMinor) > ctx.memoryMinor * 0.3
    )
      r.flags.push({
        code: 'far_from_memory',
        level: 'info',
        text: `Freight ${r.freightMinor < ctx.memoryMinor ? 'below' : 'above'} the last price on this lane in rate memory (${formatMoney(ctx.memoryMinor, ctx.currency)})`,
      });
  }
  rows.sort(
    (a, b) =>
      (a.allInMinor ?? Number.MAX_SAFE_INTEGER) - (b.allInMinor ?? Number.MAX_SAFE_INTEGER) ||
      (a.offer.transitDays.value ?? 999) - (b.offer.transitDays.value ?? 999) ||
      a.supplierName.localeCompare(b.supplierName),
  );
  const usable = rows.filter((r) => r.allInMinor !== null && !r.flags.some((f) => f.level === 'crit'));
  const complete = usable.filter(
    (r) => !r.flags.some((f) => f.code === 'missing_local_charges' || f.code === 'unclear_basis'),
  );
  const pick = complete[0] ?? usable[0] ?? null;
  if (!pick) return { rows, recommendedId: null, reason: null };
  const money = (v: number) => formatMoney(v, ctx.currency);
  const parts = [
    `Cheapest ${complete[0] === pick ? 'complete ' : ''}offer at ${money(pick.allInMinor!)} all-in`,
  ];
  if (pick.offer.validUntil.value) parts.push(`valid to ${dayMonth(pick.offer.validUntil.value)}`);
  if (pick.offer.transitDays.value !== null) parts.push(`${pick.offer.transitDays.value} days transit`);
  let reason = parts.join(', ') + '.';
  const cheaper = usable.find((r) => r !== pick && r.allInMinor! < pick.allInMinor!);
  if (cheaper) {
    const why = cheaper.flags.find((f) => f.code === 'missing_local_charges' || f.code === 'unclear_basis');
    reason += ` ${cheaper.supplierName} is ${money(pick.allInMinor! - cheaper.allInMinor!)} cheaper but ${
      why?.code === 'missing_local_charges' ? 'leaves out local charges' : 'does not say what a charge is per'
    }.`;
  }
  if (pick.flags.some((f) => f.code === 'east_coast_routing'))
    reason += ' It goes via the east coast with a trucking leg: allow for the extra days.';
  if (complete.length === 0) reason += ' No offer is complete: check the gaps before quoting.';
  return { rows, recommendedId: pick.id, reason };
}

/**
 * Where a silent supplier stands (02 §3.7 step 4, B253): a follow-up `hours` business hours after the
 * request, then, still nothing `hours` after the follow-up, a person is told. Business hours are the
 * company's working days and hours, so a request sent on Thursday evening is chased on the next workday.
 */
export function followUpStep(input: {
  sentAt: Date;
  chasedAt: Date | null;
  now: Date;
  hours: number;
  clock: ChaseClock;
}): 'wait' | 'follow_up' | 'flag' {
  if (!input.chasedAt)
    return addBusinessHours(input.sentAt, input.hours, input.clock) <= input.now ? 'follow_up' : 'wait';
  return addBusinessHours(input.chasedAt, input.hours, input.clock) <= input.now ? 'flag' : 'wait';
}
