import type { Mode, ObservationKind, RateUnit } from './enums';
import type { Surcharge } from './freight/rates';
import { convertMinor, type FxTable, type MarginRule } from './freight/quote';
import { formatMoney, formatNumber } from './format';
import { LOCODES } from './locodes';
import { observationPrice, shortDay } from './rate-memory';

// The shadow run's report (M14 §5, the sales tool): a forwarder's past emails become (a) their rate book,
// (b) what Marsa would have quoted next to what they sent, (c) a plain summary. Every number here is code's:
// totals, margins and differences are computed from stored prices and the tenant's exchange rates, never
// read from the AI.

export interface ShadowObservation {
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  originText: string;
  destinationCode: string | null;
  destinationText: string;
  unit: RateUnit;
  equipment: string | null;
  priceMinor: number;
  currency: string;
  validTo: string | null;
  observedOn: string;
  /** When the email was sent or received: orders a sold and a bought price seen the same day. */
  observedAt?: Date;
  party: string | null;
  /** Charges on top of the price (BAF, THC, FSC): part of the cost, and of what the customer paid. */
  surcharges?: readonly Surcharge[];
}

export interface ShadowRequest {
  messageId: string;
  receivedAt: Date;
  customer: string;
  lane: { mode: Mode; originCode: string; destinationCode: string } | null;
  laneText: string;
  outcome: 'priced' | 'no_rate' | 'ask_customer' | 'hand_to_person';
  /** What Marsa drafted (the recommended option), when it priced, and the margin that price carries. */
  marsa: {
    totalMinor: number;
    currency: string;
    fromMemory: boolean;
    marginPercent: number;
    /** The margin was learned from the forwarder's own past quotes, not their configured one. */
    marginLearned: boolean;
  } | null;
  /** The chargeable quantity (kg, W/M or containers) and its unit, whenever the request was complete. */
  quantity: { qty: number; unit: RateUnit | null } | null;
  /** The forwarder's own quote in the same thread, if found. */
  sent: {
    priceMinor: number;
    currency: string;
    unit: RateUnit;
    equipment: string | null;
    sentAt: Date;
    surcharges?: readonly Surcharge[];
  } | null;
  /** Why Marsa did not price: the hand-over reason, or what it asked the customer for. */
  note: string | null;
  /** How long Marsa took to draft it. */
  draftMs: number;
}

const laneKey = (mode: Mode, o: string, d: string) => `${mode}|${o}|${d}`;
const place = (code: string | null, text: string) => code ?? text.trim().toLowerCase();
const observationLane = (o: ShadowObservation) =>
  laneKey(o.mode, place(o.originCode, o.originText), place(o.destinationCode, o.destinationText));

/** A request's lane as the margins and the rate book key it. */
export function shadowLaneKey(lane: { mode: Mode; originCode: string; destinationCode: string }): string {
  return laneKey(lane.mode, lane.originCode, lane.destinationCode);
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const percentText = (p: number) => `${formatNumber(Math.round(p))}%`;

// ---------- Learned margins ----------

export interface LaneMargin {
  /** The median markup on cost, in percent. */
  percent: number;
  /** Sold prices it was learned from. */
  pairs: number;
}

/** A bought price older than this no longer says what the sold price was bought at. */
const PAIR_WINDOW_DAYS = 45;
/** Outside this, the two prices are not the same service (a typo, another unit written alike). */
const PLAUSIBLE_MARKUP = { min: 0, max: 300 };

/** Surcharges charged per unit of each rate unit: they fold into the price per unit. */
const PER_UNIT_BASIS: Record<RateUnit, Surcharge['basis']> = {
  per_kg: 'per_kg',
  per_cbm: 'per_cbm',
  per_wm: 'per_wm',
  per_20: 'per_container',
  per_40: 'per_container',
  per_40hc: 'per_container',
  per_shipment: 'per_shipment',
};

/**
 * The price per unit with its surcharges, in the price's currency: the engine marks up every cost line,
 * so a margin is learned on all-in prices. Null when a charge is on another basis (a per-shipment fee on a
 * container price) or in a currency that cannot be converted: such a price is not compared.
 */
function allInPerUnit(o: ShadowObservation, fx: FxTable): number | null {
  let total = o.priceMinor;
  for (const c of o.surcharges ?? []) {
    if (c.basis === 'percent_of_freight') {
      total += (o.priceMinor * (c.percent ?? 0)) / 100;
      continue;
    }
    if (c.basis !== PER_UNIT_BASIS[o.unit] && !(o.unit === 'per_wm' && c.basis === 'per_cbm')) return null;
    const amount =
      c.currency === o.currency ? c.amountMinor : convertMinor(c.amountMinor, c.currency, o.currency, fx);
    if (amount === null) return null;
    total += amount;
  }
  return total;
}

/** Sold and bought prices in one currency: as they are when they share one, else in the base currency. */
function comparable(sell: ShadowObservation, buy: ShadowObservation, fx: FxTable): [number, number] | null {
  const s = allInPerUnit(sell, fx);
  const b = allInPerUnit(buy, fx);
  if (s === null || b === null) return null;
  if (sell.currency === buy.currency) return [s, b];
  const sb = convertMinor(Math.round(s), sell.currency, fx.base, fx);
  const bb = convertMinor(Math.round(b), buy.currency, fx.base, fx);
  return sb === null || bb === null ? null : [sb, bb];
}

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * The forwarder's own margin per lane, from their emails: each price they sold is paired with the latest
 * price they bought on the same lane and unit, on or before that day and still valid then; the lane's
 * margin is the median markup of those pairs. With `before`, only sold prices seen before that day count,
 * so a past request is never priced with a margin learned from its own answer.
 */
export function learnedMargins(
  observations: readonly ShadowObservation[],
  fx: FxTable,
  before?: string,
): Map<string, LaneMargin> {
  const bought = observations.filter((o) => o.kind === 'bought');
  const markups = new Map<string, number[]>();
  for (const s of observations) {
    if (s.kind !== 'sold' || (before && s.observedOn >= before)) continue;
    const key = observationLane(s);
    const cost = bought
      .filter(
        (b) =>
          observationLane(b) === key &&
          b.unit === s.unit &&
          (b.equipment ?? null) === (s.equipment ?? null) &&
          // Bought before it was sold: by the hour when both are known (a rate that came in after the
          // quote that afternoon was not its cost), else by the day.
          (b.observedAt && s.observedAt ? b.observedAt <= s.observedAt : b.observedOn <= s.observedOn) &&
          daysBetween(b.observedOn, s.observedOn) <= PAIR_WINDOW_DAYS &&
          (b.validTo === null || b.validTo >= s.observedOn),
      )
      .sort((a, b) => b.observedOn.localeCompare(a.observedOn))[0];
    if (!cost) continue;
    const pair = comparable(s, cost, fx);
    if (!pair) continue;
    const [sell, buy] = pair;
    if (buy <= 0) continue;
    const markup = (sell / buy - 1) * 100;
    if (markup <= PLAUSIBLE_MARKUP.min || markup > PLAUSIBLE_MARKUP.max) continue;
    markups.set(key, [...(markups.get(key) ?? []), markup]);
  }
  return new Map(
    [...markups].map(([key, values]) => [
      key,
      { percent: Math.round(median(values)! * 10) / 10, pairs: values.length },
    ]),
  );
}

/**
 * Learned margins as lane margin rules for the pricing engine: above every configured rule, so the dry run
 * prices with what the forwarder actually charges. Lanes known only by their words have no rule.
 */
export function learnedMarginRules(margins: Map<string, LaneMargin>): MarginRule[] {
  return [...margins].flatMap(([key, m]) => {
    const [mode, originCode, destinationCode] = key.split('|') as [Mode, string, string];
    if (!/^[A-Z]{5}$/.test(originCode) || !/^[A-Z]{5}$/.test(destinationCode)) return [];
    return [
      {
        scope: 'lane' as const,
        mode,
        customerId: null,
        originCode,
        destinationCode,
        markupType: 'percent' as const,
        markupValue: m.percent,
        minMarginMinor: null,
        floorPercent: null,
        priority: Number.MAX_SAFE_INTEGER,
      },
    ];
  });
}

/**
 * The currency Marsa quotes a past request in: the one the forwarder answered it in, else the one they
 * usually quote the lane in, else the mode, before that day; else the tenant's. Sea freight in the Gulf is
 * quoted in USD, so a draft in AED would be compared with nothing the customer saw.
 */
export function shadowCurrency(
  observations: readonly ShadowObservation[],
  input: {
    lane: { mode: Mode; originCode: string; destinationCode: string } | null;
    before: string;
    sentCurrency: string | null;
    fallback: string;
  },
): string {
  if (input.sentCurrency) return input.sentCurrency;
  if (!input.lane) return input.fallback;
  const sold = observations.filter((o) => o.kind === 'sold' && o.observedOn < input.before);
  const usual = (list: readonly ShadowObservation[]) => {
    const counts = new Map<string, number>();
    for (const o of list) counts.set(o.currency, (counts.get(o.currency) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  };
  const key = shadowLaneKey(input.lane);
  const mode = input.lane.mode;
  return (
    usual(sold.filter((o) => observationLane(o) === key)) ??
    usual(sold.filter((o) => o.mode === mode)) ??
    input.fallback
  );
}

/**
 * The forwarder's quote for the lane asked: one reply can price several lanes ("Dubai–Frankfurt and
 * Dubai–London"), so only a price on the same lane is their answer, the first reply's first. Without a lane
 * it is theirs only when every price in the thread is for one lane.
 */
export function sentForLane<
  T extends { mode: Mode; originCode: string | null; destinationCode: string | null },
>(sold: readonly T[], lane: { mode: Mode; originCode: string; destinationCode: string } | null): T | null {
  if (lane)
    return (
      sold.find(
        (o) =>
          o.mode === lane.mode &&
          o.originCode === lane.originCode &&
          o.destinationCode === lane.destinationCode,
      ) ?? null
    );
  const lanes = new Set(sold.map((o) => `${o.mode}|${o.originCode}|${o.destinationCode}`));
  return lanes.size === 1 ? sold[0]! : null;
}

/** Currencies in the emails with no exchange rate: their prices can be neither converted nor compared. */
export function currenciesWithoutRate(observations: readonly ShadowObservation[], fx: FxTable): string[] {
  return [...new Set(observations.map((o) => o.currency))]
    .filter((c) => c !== fx.base && fx.rates[c] === undefined)
    .sort();
}

/**
 * The requests a shadow run compares: the first in each thread. A later message in the thread ("can you do
 * better?", "any update?") is negotiation, and the forwarder's answer compared is the thread's first quote
 * anyway. A request with no thread stands alone. Input in the order the requests arrived.
 */
export function firstRequestPerThread<T extends { threadId: string | null }>(requests: readonly T[]): T[] {
  const seen = new Set<string>();
  return requests.filter((r) => {
    if (!r.threadId) return true;
    if (seen.has(r.threadId)) return false;
    seen.add(r.threadId);
    return true;
  });
}

// ---------- The rate book ----------

export interface RateBookLane {
  key: string;
  title: string;
  mode: Mode;
  modeText: string;
  /** "your margin 54%" when Marsa learned one on this lane. */
  marginText: string | null;
  rows: Array<{ kind: 'Sold' | 'Bought'; party: string; price: string; date: string; validity: string }>;
}

// The report's fonts are Latin: words written only in Arabic would print as nothing.
const hasLatin = (text: string | null | undefined) => Boolean(text && /[A-Za-z]/.test(text));
const LOCODE_NAME = new Map(LOCODES.map((l) => [l.code, l.name]));
/** A place as written, else the name of its code, else a note that it was written in Arabic. */
const placeText = (text: string, code: string | null) =>
  hasLatin(text) ? text : ((code && LOCODE_NAME.get(code)) ?? code ?? '(written in Arabic)');

const MODE_TEXT: Record<Mode, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };

/** A price as written; a whole-shipment total says so, so it is not read as a rate per kg or container. */
const bookPrice = (o: ShadowObservation) =>
  o.unit === 'per_shipment' ? `${observationPrice(o)} (total)` : observationPrice(o);

/** Observations grouped by lane, busiest lanes first, each lane newest first. */
export function rateBook(
  observations: ShadowObservation[],
  margins: Map<string, LaneMargin> = new Map(),
): RateBookLane[] {
  const lanes = new Map<string, { lane: RateBookLane; latest: string; seen: ShadowObservation[] }>();
  for (const o of observations) {
    const key = observationLane(o);
    const margin = margins.get(key);
    const entry = lanes.get(key) ?? {
      lane: {
        key,
        title: `${placeText(o.originText, o.originCode)} → ${placeText(o.destinationText, o.destinationCode)}`,
        mode: o.mode,
        modeText: MODE_TEXT[o.mode],
        marginText: margin ? `your margin ${percentText(margin.percent)}` : null,
        rows: [],
      },
      latest: '',
      seen: [],
    };
    entry.seen.push(o);
    if (o.observedOn > entry.latest) entry.latest = o.observedOn;
    lanes.set(key, entry);
  }
  return [...lanes.values()]
    .sort(
      (a, b) =>
        b.seen.length - a.seen.length ||
        b.latest.localeCompare(a.latest) ||
        a.lane.key.localeCompare(b.lane.key),
    )
    .map(({ lane, seen }) => ({
      ...lane,
      // Newest first, by the day it was seen (not by the day's words).
      rows: [...seen]
        .sort((a, b) => b.observedOn.localeCompare(a.observedOn))
        .map((o) => ({
          kind: o.kind === 'sold' ? ('Sold' as const) : ('Bought' as const),
          party: hasLatin(o.party) ? o.party! : '-',
          price: bookPrice(o),
          date: shortDay(o.observedOn),
          validity: o.validTo ? `to ${shortDay(o.validTo)}` : '-',
        })),
    }));
}

// ---------- What Marsa would have quoted ----------

const QTY_UNITS: Record<Mode, RateUnit[]> = {
  air: ['per_kg'],
  sea_lcl: ['per_wm', 'per_cbm'],
  sea_fcl: ['per_20', 'per_40', 'per_40hc'],
  road: ['per_kg'],
};

/**
 * What the forwarder charged, as a total comparable with Marsa's: a total as written, or a per-unit
 * price times the quantity Marsa priced when the units agree (a 40HC price for a 40HC request). Null when
 * the two cannot be compared honestly.
 */
export function sentTotal(r: Pick<ShadowRequest, 'sent' | 'quantity' | 'lane'>): number | null {
  if (!r.sent) return null;
  // Their own surcharges are part of what the customer paid; one in another currency cannot be added.
  const charges = r.sent.surcharges ?? [];
  if (charges.some((c) => c.currency !== r.sent!.currency && c.basis !== 'percent_of_freight')) return null;
  const perShipment = charges
    .filter((c) => c.basis === 'per_shipment')
    .reduce((t, c) => t + c.amountMinor, 0);
  const percent = charges
    .filter((c) => c.basis === 'percent_of_freight')
    .reduce((t, c) => t + (c.percent ?? 0), 0);
  if (r.sent.unit === 'per_shipment') {
    if (charges.some((c) => c.basis !== 'per_shipment' && c.basis !== 'percent_of_freight')) return null;
    return Math.round(r.sent.priceMinor * (1 + percent / 100)) + perShipment;
  }
  if (!r.quantity || !r.lane || r.quantity.qty <= 0) return null;
  const sameUnit =
    r.quantity.unit === r.sent.unit ||
    (r.quantity.unit === null && QTY_UNITS[r.lane.mode].includes(r.sent.unit));
  if (!sameUnit || !QTY_UNITS[r.lane.mode].includes(r.sent.unit)) return null;
  const perUnit = charges.filter((c) => c.basis !== 'per_shipment' && c.basis !== 'percent_of_freight');
  const sentUnit = r.sent.unit;
  if (
    perUnit.some(
      (c) => c.basis !== PER_UNIT_BASIS[sentUnit] && !(sentUnit === 'per_wm' && c.basis === 'per_cbm'),
    )
  )
    return null;
  const unitPrice = r.sent.priceMinor * (1 + percent / 100) + perUnit.reduce((t, c) => t + c.amountMinor, 0);
  return Math.round(unitPrice * r.quantity.qty) + perShipment;
}

const CONTAINER: Partial<Record<RateUnit, string>> = { per_20: '20GP', per_40: '40GP', per_40hc: '40HC' };

/** The shipment priced: "1 × 40HC", "7.2 W/M", "480 kg"; "-" when the request was not complete. */
export function shipmentText(r: Pick<ShadowRequest, 'quantity' | 'lane'>): string {
  if (!r.quantity || r.quantity.qty <= 0 || !r.lane) return '-';
  const { qty, unit } = r.quantity;
  // As many decimals as the quantity has, up to two: 7.2 W/M, 480 kg, 12.75 kg.
  const n = formatNumber(qty, { decimals: Number.isInteger(qty) ? 0 : Number.isInteger(qty * 10) ? 1 : 2 });
  const container = unit ? CONTAINER[unit] : undefined;
  if (container) return `${n} × ${container}`;
  if (r.lane.mode === 'sea_lcl') return `${n} W/M`;
  if (unit === 'per_kg' || r.lane.mode === 'air') return `${n} kg`;
  return '-';
}

/** "45 min", "3 h 10 min", "2 days". */
export function durationText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `${Math.round(h / 24)} days`;
}

export interface ShadowRow {
  date: string;
  customer: string;
  lane: string;
  shipment: string;
  sent: string;
  marsa: string;
  /** The margin Marsa's price carries: "54% (learned)", or "14% (settings)" from the tenant's rules. */
  margin: string;
  /** "USD 186 lower", "USD 18 higher", "Same", or "-". */
  difference: string;
  /** Marsa − sent, in Marsa's currency (negative: Marsa lower). Null: not comparable. */
  differenceMinor: number | null;
  /** The same in the tenant's currency, to rank differences across currencies. */
  differenceBaseMinor: number | null;
  /** Marsa − sent as a share of what was sent, in percent. */
  differencePercent: number | null;
  theirTime: string;
  marsaTime: string;
  /** Why Marsa did not price, said under the table. */
  note: string | null;
}

const OUTCOME: Record<Exclude<ShadowRequest['outcome'], 'priced'>, string> = {
  no_rate: 'No bought rate yet',
  ask_customer: 'Asks for details',
  hand_to_person: 'Left to a person',
};

export function shadowRows(requests: ShadowRequest[], fx: FxTable, timeZone: string): ShadowRow[] {
  const day = (d: Date) => shortDay(new Intl.DateTimeFormat('en-CA', { timeZone }).format(d));
  return [...requests]
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())
    .map((r) => {
      const total = sentTotal(r);
      // Compared in Marsa's currency, which is the forwarder's own when their quote was found.
      const sentInMarsa =
        total !== null && r.sent && r.marsa
          ? convertMinor(total, r.sent.currency, r.marsa.currency, fx)
          : null;
      const differenceMinor = sentInMarsa !== null && r.marsa ? r.marsa.totalMinor - sentInMarsa : null;
      const differenceBaseMinor =
        differenceMinor !== null && r.marsa
          ? convertMinor(differenceMinor, r.marsa.currency, fx.base, fx)
          : null;
      return {
        date: day(r.receivedAt),
        customer: r.customer,
        lane: r.laneText,
        shipment: shipmentText(r),
        sent: r.sent
          ? total !== null
            ? formatMoney(total, r.sent.currency)
            : observationPrice({ ...r.sent })
          : 'Not found',
        marsa: r.marsa
          ? formatMoney(r.marsa.totalMinor, r.marsa.currency)
          : // A lane with a rate that could not be used (sizes, dates) is not "no bought rate yet".
            r.outcome === 'no_rate' && r.note
            ? 'See below'
            : OUTCOME[r.outcome as keyof typeof OUTCOME],
        margin: r.marsa
          ? `${percentText(r.marsa.marginPercent)} ${r.marsa.marginLearned ? '(learned)' : '(settings)'}`
          : '-',
        difference:
          differenceMinor === null || !r.marsa
            ? '-'
            : differenceMinor === 0
              ? 'Same'
              : `${formatMoney(Math.abs(differenceMinor), r.marsa.currency)} ${differenceMinor < 0 ? 'lower' : 'higher'}`,
        differenceMinor,
        differenceBaseMinor,
        differencePercent:
          differenceMinor !== null && sentInMarsa ? (differenceMinor / sentInMarsa) * 100 : null,
        theirTime: r.sent ? durationText(r.sent.sentAt.getTime() - r.receivedAt.getTime()) : '-',
        marsaTime: durationText(r.draftMs),
        note: r.outcome === 'priced' ? null : r.note,
      };
    });
}

// ---------- The summary ----------

export interface ShadowSummary {
  requests: number;
  priced: number;
  asked: number;
  handed: number;
  noRate: number;
  sentFound: number;
  lanesAsked: number;
  lanesWithBought: number;
  biggest: Array<{ customer: string; lane: string; date: string; difference: string }>;
  lines: string[];
}

/** Within this share of what the forwarder sent, Marsa's price counts as the same answer. */
const CLOSE_PERCENT = 5;

/** The plain summary: what Marsa did, how fast against them, whose margins, how close, the gaps, the lanes. */
export function shadowSummary(
  requests: ShadowRequest[],
  observations: ShadowObservation[],
  rows: ShadowRow[],
  options: { margins: Map<string, LaneMargin>; defaultMarginPercent: number; fx: FxTable },
): ShadowSummary {
  const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const count = (outcome: ShadowRequest['outcome']) => requests.filter((r) => r.outcome === outcome).length;
  const priced = count('priced');
  const asked = count('ask_customer');
  // A rate it could not use (container sizes, dates) is for a person, not "no bought rate yet".
  const blocked = requests.filter((r) => r.outcome === 'no_rate' && r.note).length;
  const handed = count('hand_to_person') + blocked;
  const noRate = count('no_rate') - blocked;
  const did = [
    priced ? `drafted a price for ${priced}` : null,
    asked ? `asked the customer for details on ${asked}` : null,
    handed ? `left ${handed} to a person` : null,
    noRate ? `had no bought rate yet for ${noRate}` : null,
  ].filter((p): p is string => p !== null);
  const doneText =
    did.length > 1 ? `${did.slice(0, -1).join(', ')} and ${did.at(-1)}` : (did[0] ?? 'priced none');

  const replies = requests.flatMap((r) => (r.sent ? [r.sent.sentAt.getTime() - r.receivedAt.getTime()] : []));
  const theirs = median(replies);
  const marsa = median(requests.map((r) => r.draftMs));

  // The margins the drafts carry, not those learned after the last request: a lane counts once a row was
  // priced with its learned margin, and "typically" is the median margin of those rows.
  const learnedRows = requests.filter((r) => r.marsa?.marginLearned && r.lane);
  const usedLanes = new Set(learnedRows.map((r) => shadowLaneKey(r.lane!)));
  const used = [...options.margins].filter(([key]) => usedLanes.has(key)).map(([, m]) => m);
  const pairs = used.reduce((n, m) => n + m.pairs, 0);
  const typical = median(learnedRows.map((r) => r.marsa!.marginPercent));

  const comparable = rows.filter((r) => r.differencePercent !== null);
  const close = comparable.filter((r) => Math.abs(r.differencePercent!) <= CLOSE_PERCENT).length;
  const lower = comparable.filter((r) => r.differencePercent! < -CLOSE_PERCENT).length;
  const higher = comparable.length - close - lower;
  // Only real gaps: a price within 5% of theirs is the same answer, however large the shipment.
  const biggest = rows
    .filter(
      (r) =>
        r.differenceBaseMinor !== null &&
        r.differencePercent !== null &&
        Math.abs(r.differencePercent) > CLOSE_PERCENT,
    )
    .sort((a, b) => Math.abs(b.differenceBaseMinor!) - Math.abs(a.differenceBaseMinor!))
    .slice(0, 3)
    .map((r) => ({ customer: r.customer, lane: r.lane, date: r.date, difference: r.difference }));

  const lanes = new Set(requests.flatMap((r) => (r.lane ? [shadowLaneKey(r.lane)] : [])));
  const boughtLanes = new Set(observations.filter((o) => o.kind === 'bought').map(observationLane));
  const lanesWithBought = [...lanes].filter((l) => boughtLanes.has(l)).length;
  const sentFound = requests.filter((r) => r.sent !== null).length;
  const unconverted = currenciesWithoutRate(observations, options.fx);

  return {
    requests: requests.length,
    priced,
    asked,
    handed,
    noRate,
    sentFound,
    lanesAsked: lanes.size,
    lanesWithBought,
    biggest,
    lines: [
      ...(unconverted.length
        ? [
            `Prices in ${unconverted.join(' and ')} could not be converted: add ${unconverted.length === 1 ? 'its exchange rate' : 'their exchange rates'} in Settings › Invoices and run the shadow run again.`,
          ]
        : []),
      `${s(requests.length, 'quote request', 'quote requests')} found: Marsa ${doneText}.`,
      ...(theirs !== null && marsa !== null
        ? [
            `You replied in ${durationText(theirs)} (the median of the ${s(sentFound, 'reply', 'replies')} found); Marsa drafted in ${durationText(marsa)}.`,
          ]
        : []),
      usedLanes.size > 0
        ? `Marsa priced with your own margins: learned on ${s(usedLanes.size, 'lane', 'lanes')} from ${s(pairs, 'quote', 'quotes')} where it saw both your buying and your selling price (typically ${percentText(typical!)}). Where it had none yet, it used the margins in your settings (${percentText(options.defaultMarginPercent)} by default).`
        : options.margins.size > 0
          ? `Marsa saw both your buying and your selling price on ${s(options.margins.size, 'lane', 'lanes')} only after these requests, so it priced them with the margins in your settings (${percentText(options.defaultMarginPercent)} by default).`
          : `No lane had both your buying and your selling price yet, so Marsa used the margins in your settings (${percentText(options.defaultMarginPercent)} by default).`,
      ...(comparable.length > 0
        ? [
            `Against your own quotes (${comparable.length} comparable): Marsa within ${CLOSE_PERCENT}% on ${close}, lower on ${lower}, higher on ${higher}.`,
          ]
        : []),
      ...(biggest.length
        ? [
            `Biggest gaps: ${biggest.map((b) => `${b.customer}, ${b.lane}, ${b.date} (Marsa ${b.difference})`).join('; ')}.`,
          ]
        : []),
      ...(lanes.size > 0
        ? [
            noRate > 0
              ? `For ${s(noRate, 'request', 'requests')} Marsa had no bought rate yet on the day; it now has one for ${lanesWithBought} of the ${s(lanes.size, 'lane', 'lanes')} asked about.`
              : `Marsa now has a bought rate for ${lanesWithBought} of the ${s(lanes.size, 'lane', 'lanes')} asked about.`,
          ]
        : []),
    ],
  };
}
