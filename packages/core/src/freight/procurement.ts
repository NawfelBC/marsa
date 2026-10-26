import type { ChaseClock } from '../chases';
import { addDays, localDateString, weekdayOf, zonedTime } from '../time';
import { convertMinor, type FxTable } from './quote';

// The Procurement Officer's rules (02 §3.7), all code: which partners to ask, the reply deadline in
// business hours, when to chase the slow ones, and how replies compare once converted to one currency.

const HOUR = 3_600_000;

/** `hours` business hours after `from`: working days inside the working day, holidays skipped (02 §3.7 step 3). */
export function addBusinessHours(from: Date, hours: number, clock: ChaseClock): Date {
  let left = hours * HOUR;
  let day = localDateString(from, clock.timeZone);
  for (let i = 0; i < 400; i++) {
    if (clock.workingDays.includes(weekdayOf(day)) && !clock.publicHolidays.includes(day)) {
      const open = zonedTime(day, clock.workdayStart, clock.timeZone).getTime();
      const close = zonedTime(day, clock.workdayEnd, clock.timeZone).getTime();
      const start = Math.max(open, from.getTime());
      if (close > start) {
        if (start + left <= close) return new Date(start + left);
        left -= close - start;
      }
    }
    day = addDays(day, 1);
  }
  throw new Error('No business hours in the next 400 days');
}

/**
 * The regions a country's partners may be tagged with (the partner directory's regions). A partner also
 * covers a country it is tagged with by code ("OM"), so any country can be covered without a region.
 */
export const REGIONS_OF_COUNTRY: Record<string, string[]> = {
  KE: ['east_africa'],
  TZ: ['east_africa'],
  UG: ['east_africa'],
  RW: ['east_africa'],
  ET: ['east_africa'],
  AE: ['gcc', 'middle_east'],
  SA: ['ksa', 'gcc', 'middle_east'],
  OM: ['gcc', 'middle_east'],
  QA: ['gcc', 'middle_east'],
  KW: ['gcc', 'middle_east'],
  BH: ['gcc', 'middle_east'],
  JO: ['middle_east'],
  IQ: ['middle_east'],
  DE: ['europe'],
  NL: ['europe'],
  BE: ['europe'],
  FR: ['europe'],
  IT: ['europe'],
  ES: ['europe'],
  GB: ['europe'],
  PL: ['europe'],
  IN: ['india'],
  PK: ['south_asia'],
  BD: ['south_asia'],
  KZ: ['central_asia'],
  UZ: ['central_asia'],
  CN: ['asia'],
  BR: ['latam'],
};

/** Services a partner can be tagged with; a partner tagged with none is a general agent (does all). */
export const SERVICE_TAGS = ['customs', 'door_delivery', 'trucking'] as const;
export type ServiceTag = (typeof SERVICE_TAGS)[number];

/** What a request needs from the partner: clearance and delivery for door work, trucking by road. */
export function servicesFor(cargo: { serviceScope?: unknown }, mode: string | null): ServiceTag[] {
  const door = cargo.serviceScope === 'door_to_door' || cargo.serviceScope === 'port_to_door';
  return [
    ...(door ? (['customs', 'door_delivery'] as const) : []),
    ...(mode === 'road' ? (['trucking'] as const) : []),
  ];
}

export interface PartnerCandidate {
  id: string;
  name: string;
  country: string | null;
  tags: string[];
  /** Share of past requests answered (0–1), null without history. */
  responseRate: number | null;
  /** Median hours to reply, null without history. */
  medianReplyHours: number | null;
  /** Share of quotes won with their rate (0–1), null without history. */
  winShare: number | null;
  preferred: boolean;
}

/**
 * The partners to ask for a destination (02 §3.7 step 1): those covering its country (by their own
 * country, a tag with its code, or one of its regions) and offering the services needed, ranked by the
 * preferred flag, response rate, reply time and win share; at most `count`. Fewer than two means a person
 * sets partners up first.
 */
export function selectPartners(
  candidates: PartnerCandidate[],
  destinationCountry: string,
  count: number,
  services: readonly ServiceTag[] = [],
): { partners: PartnerCandidate[]; handToPerson: string | null } {
  const regions = REGIONS_OF_COUNTRY[destinationCountry] ?? [];
  const covers = (c: PartnerCandidate) =>
    c.country === destinationCountry ||
    c.tags.includes(destinationCountry) ||
    regions.some((r) => c.tags.includes(r));
  const offers = (c: PartnerCandidate) => {
    const offered = c.tags.filter((t): t is ServiceTag => (SERVICE_TAGS as readonly string[]).includes(t));
    return offered.length === 0 || services.every((s) => offered.includes(s));
  };
  const covering = candidates.filter((c) => covers(c) && offers(c));
  const score = (c: PartnerCandidate) =>
    (c.preferred ? 10 : 0) +
    (c.responseRate ?? 0.5) * 4 +
    (c.medianReplyHours === null ? 1 : Math.max(0, 2 - c.medianReplyHours / 4)) +
    (c.winShare ?? 0.2) * 2;
  const partners = [...covering]
    .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))
    .slice(0, count);
  return {
    partners,
    handToPerson: partners.length < 2 ? `Fewer than two partners set up for ${destinationCountry}` : null,
  };
}

export interface PartnerReply {
  partnerId: string;
  partnerName: string;
  /** The partner's all-in total, or null when only lines were given. */
  totalMinor: number | null;
  currency: string | null;
  lines: Array<{ description: string; amountMinor: number; currency: string; basis: string }>;
  transitDays: number | null;
  /** YYYY-MM-DD. */
  validUntil: string | null;
  receivedAt: Date;
}

export interface ComparedReply extends PartnerReply {
  /** In the quote currency. */
  comparableMinor: number;
  /** Lines priced per kg, cbm or container, worked out with the shipment's quantities. */
  computed: boolean;
}

/**
 * Replies on one footing (02 §3.7 step 6): converted to the quote currency, per-unit lines worked out
 * with the shipment's quantities, the latest reply per partner, those not valid on the ready date left
 * out. Best first: the lowest total, then the faster. A reply in a currency without a rate is left out
 * and named, so a person can add the rate.
 */
export function compareReplies(
  replies: PartnerReply[],
  ctx: {
    fx: FxTable;
    currency: string;
    chargeableKg: number;
    volumeCbm: number;
    containers: number;
    readyDate: string;
  },
): { ranked: ComparedReply[]; missingRates: string[] } {
  const latest = new Map<string, PartnerReply>();
  for (const r of [...replies].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime()))
    latest.set(r.partnerId, r);
  const missingRates = new Set<string>();
  const ranked: ComparedReply[] = [];
  for (const r of latest.values()) {
    if (r.validUntil !== null && r.validUntil < ctx.readyDate) continue;
    const qty = (basis: string) =>
      basis === 'per_kg'
        ? ctx.chargeableKg
        : basis === 'per_cbm' || basis === 'per_wm'
          ? ctx.volumeCbm
          : basis === 'per_container'
            ? Math.max(1, ctx.containers)
            : 1;
    const parts =
      r.totalMinor !== null && r.currency
        ? [{ amount: r.totalMinor, currency: r.currency }]
        : r.lines.map((l) => ({ amount: Math.round(l.amountMinor * qty(l.basis)), currency: l.currency }));
    if (parts.length === 0) continue;
    // A per-kg or per-cbm price on a quantity we do not know cannot be compared: never rank it as free.
    if (r.totalMinor === null && r.lines.some((l) => l.basis !== 'per_shipment' && !(qty(l.basis) > 0)))
      continue;
    let sum = 0;
    let ok = true;
    for (const p of parts) {
      const v = convertMinor(p.amount, p.currency, ctx.currency, ctx.fx);
      if (v === null) {
        missingRates.add(p.currency);
        ok = false;
        break;
      }
      sum += v;
    }
    if (!ok) continue;
    ranked.push({
      ...r,
      comparableMinor: sum,
      computed: r.totalMinor === null && r.lines.some((l) => l.basis !== 'per_shipment'),
    });
  }
  ranked.sort(
    (a, b) => a.comparableMinor - b.comparableMinor || (a.transitDays ?? 99) - (b.transitDays ?? 99),
  );
  return { ranked, missingRates: [...missingRates] };
}

/**
 * Whether the quote can go ahead (02 §3.7 step 7): enough replies, or the deadline passed with at least
 * one; none at the deadline extends it once.
 */
export function procurementState(input: {
  replied: number;
  minResponses: number;
  deadlinePassed: boolean;
  extended: boolean;
}): 'wait' | 'proceed' | 'extend' | 'hand_to_person' {
  if (input.replied >= input.minResponses) return 'proceed';
  if (!input.deadlinePassed) return 'wait';
  if (input.replied > 0) return 'proceed';
  return input.extended ? 'hand_to_person' : 'extend';
}
