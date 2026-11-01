import type {
  ImportStatus,
  MessageSource,
  Mode,
  ObservationKind,
  ObservationSourceKind,
  ObservationStatus,
  RateUnit,
} from './enums';
import { currencyExponent, formatMoney, normalizeCurrency } from './format';
import type { LocationGroups, RateRow, Surcharge, SurchargeBasis } from './freight/rates';
import { resolveLocation } from './locations';
import { LOCODES, locodeCandidates } from './locodes';
import { addDays } from './time';

// Rate memory (M14, 02 §3.6b): prices read from a forwarder's past emails (quotes they sent, rates partners
// and carriers sent them). An observation is evidence, never a fact: it carries its source and confidence,
// and it prices a quote only as a draft a person must confirm. Everything here is pure: the AI reads the
// words, code decides what is kept, which observation fits a lane and how it becomes a rate.

// ---------- History never acts ----------

/** Work a historical or uploaded message may cause: reading it for rate memory, nothing else. */
export const HISTORY_JOBS = ['rates.observe'] as const;

/** Only live mail reaches the crew; `history` and `upload` messages are read for rate memory only. */
export function reachesCrew(source: MessageSource | null | undefined): boolean {
  return (source ?? 'live') === 'live';
}

/** Whether a message from this source may queue this job (the coordinator's downstream and every hop). */
export function mayQueueFor(source: MessageSource | null | undefined, job: string): boolean {
  return reachesCrew(source) || (HISTORY_JOBS as readonly string[]).includes(job);
}

// ---------- What an extraction gives, and what code keeps ----------

export interface Field<T> {
  value: T | null;
  confidence: number;
  quote: string | null;
}

export interface ExtractedSurcharge {
  name: string;
  amount: number;
  currency: string | null;
  basis: SurchargeBasis | 'unknown';
}

/** One price as the model read it, every field with its own evidence (06 §8.1). */
export interface ExtractedObservation {
  kind: ObservationKind;
  mode: Field<Mode>;
  origin: Field<string>;
  originLocode: string | null;
  destination: Field<string>;
  destinationLocode: string | null;
  via: Field<string>;
  unit: Field<RateUnit>;
  equipment: Field<string>;
  price: Field<number>;
  currency: Field<string>;
  minCharge: Field<number>;
  transitDays: Field<number>;
  validFrom: Field<string>;
  validTo: Field<string>;
  party: Field<string>;
  surcharges: ExtractedSurcharge[];
  confidence: number;
}

export interface NormalisedObservation {
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  originText: string;
  destinationCode: string | null;
  destinationText: string;
  viaCode: string | null;
  unit: RateUnit;
  equipment: string | null;
  priceMinor: number;
  currency: string;
  minChargeMinor: number | null;
  transitDays: number | null;
  validFrom: string | null;
  validTo: string | null;
  partyName: string | null;
  surcharges: Surcharge[];
  /** The lowest confidence of the fields pricing depends on (06 §8.2: the minimum, not the average). */
  confidence: number;
  evidence: Record<string, { quote: string | null; confidence: number }>;
}

export type NormaliseResult =
  | { ok: true; observation: NormalisedObservation }
  | { ok: false; reason: 'no_price' | 'no_currency' | 'no_lane' | 'no_mode' | 'no_unit' | 'bad_price' };

const EQUIPMENT_UNIT: Record<string, RateUnit> = {
  '20GP': 'per_20',
  '20DV': 'per_20',
  '20': 'per_20',
  '40GP': 'per_40',
  '40DV': 'per_40',
  '40': 'per_40',
  '40HC': 'per_40hc',
  '40HQ': 'per_40hc',
};

const SPECIAL_EQUIPMENT = /^(\d+x)?45|rf$|reefer|rh$|ot$|opentop|fr$|flatrack|tank|tk$|platform|pl$/i;

/** "40'HC", "40 hc", "1x40HQ" → "40HC"; anything else that is not a container size → null. */
export function equipmentCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text
    .toUpperCase()
    .replace(/^\d+\s*X\s*/, '')
    .replace(/['’\s-]/g, '')
    .replace(/FT|FOOT|FEET/g, '');
  const m = /^(20|40|45)(GP|DV|HC|HQ|ST|DC)?$/.exec(t);
  if (!m) return null;
  const size = m[1]!;
  const type = m[2] ?? 'GP';
  if (size === '45') return '45HC';
  if (type === 'HC' || type === 'HQ') return `${size}HC`;
  return `${size}GP`;
}

const LOCODE_SET = new Set(LOCODES.map((l) => l.code));

/**
 * The UN/LOCODE for a place as written: the pricing locations first (the codes rate sheets use), then the
 * model's suggestion only when it is a real code that code's own candidates for the words include. Never
 * a guess: unknown words keep no code, and the observation is then shown but cannot match a lane exactly.
 */
export function placeCode(text: string | null, suggestion: string | null, mode: Mode): string | null {
  if (!text) return null;
  const known = resolveLocation(text, mode);
  if (known) return known;
  const code = suggestion?.trim().toUpperCase() ?? null;
  if (!code || !LOCODE_SET.has(code)) return null;
  const kind = mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea';
  return locodeCandidates(text, { mode: kind, limit: 5 }).some((l) => l.code === code) ? code : null;
}

const toMinor = (amount: number, currency: string) => Math.round(amount * 10 ** currencyExponent(currency));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isoOrNull = (v: string | null) => (v && ISO_DATE.test(v) ? v : null);

/** The unit implied when the model gave none: a container size, else the mode's usual unit. */
function unitFor(mode: Mode, unit: RateUnit | null, equipment: string | null): RateUnit | null {
  if (mode === 'sea_fcl') return (equipment ? EQUIPMENT_UNIT[equipment] : undefined) ?? unit;
  if (unit) return unit;
  if (mode === 'air') return 'per_kg';
  if (mode === 'sea_lcl') return 'per_wm';
  return null;
}

/**
 * What code keeps of one extracted price: a known mode and unit, a price and an ISO currency (the original
 * one, never converted), places resolved to codes where code can, ISO dates only. A field the model did not
 * give stays empty: nothing is invented. Confidence is the lowest of the fields pricing depends on.
 */
export function normaliseObservation(x: ExtractedObservation): NormaliseResult {
  const mode = x.mode.value;
  if (!mode) return { ok: false, reason: 'no_mode' };
  if (x.price.value === null) return { ok: false, reason: 'no_price' };
  if (!Number.isFinite(x.price.value) || x.price.value <= 0) return { ok: false, reason: 'bad_price' };
  const currency = normalizeCurrency(x.currency.value);
  if (!currency) return { ok: false, reason: 'no_currency' };
  const originText = x.origin.value?.trim() ?? '';
  const destinationText = x.destination.value?.trim() ?? '';
  if (!originText || !destinationText) return { ok: false, reason: 'no_lane' };
  // A reefer, open top, flat rack, tank or 45′ price is not what a dry 20′/40′ costs: never remembered as one.
  if (
    mode === 'sea_fcl' &&
    x.equipment.value &&
    SPECIAL_EQUIPMENT.test(x.equipment.value.replace(/['’\s-]/g, ''))
  )
    return { ok: false, reason: 'no_unit' };
  const equipment = mode === 'sea_fcl' ? equipmentCode(x.equipment.value) : null;
  // A quote's total for the whole shipment ("2 × 40HC, total USD 4,900") stays a total: filed per
  // container it would read as twice the price in the shadow run and teach a margin of 200%.
  const soldTotal = x.kind === 'sold' && mode === 'sea_fcl' && x.unit.value === 'per_shipment' && equipment;
  const unit = soldTotal ? 'per_shipment' : unitFor(mode, x.unit.value, equipment);
  if (!unit) return { ok: false, reason: 'no_unit' };
  if (mode === 'sea_fcl' && !soldTotal && !['per_20', 'per_40', 'per_40hc'].includes(unit))
    return { ok: false, reason: 'no_unit' };
  const surcharges: Surcharge[] = x.surcharges.flatMap((s) => {
    const cur = normalizeCurrency(s.currency) ?? currency;
    if (s.basis === 'unknown' || !Number.isFinite(s.amount) || s.amount <= 0) return [];
    return [
      {
        code: s.name
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .slice(0, 12),
        name: s.name.slice(0, 80),
        basis: s.basis,
        amountMinor: s.basis === 'percent_of_freight' ? 0 : toMinor(s.amount, cur),
        ...(s.basis === 'percent_of_freight' ? { percent: s.amount } : {}),
        currency: cur,
      },
    ];
  });
  const critical = [x.price, x.currency, x.origin, x.destination].map((f) => f.confidence);
  const confidence = Math.min(x.confidence, ...critical);
  const evidence: NormalisedObservation['evidence'] = {};
  for (const [key, f] of Object.entries({
    mode: x.mode,
    origin: x.origin,
    destination: x.destination,
    unit: x.unit,
    equipment: x.equipment,
    price: x.price,
    currency: x.currency,
    minCharge: x.minCharge,
    transitDays: x.transitDays,
    validFrom: x.validFrom,
    validTo: x.validTo,
    party: x.party,
  }))
    if (f.value !== null) evidence[key] = { quote: f.quote, confidence: f.confidence };
  return {
    ok: true,
    observation: {
      kind: x.kind,
      mode,
      originCode: placeCode(originText, x.originLocode, mode),
      originText: originText.slice(0, 120),
      destinationCode: placeCode(destinationText, x.destinationLocode, mode),
      destinationText: destinationText.slice(0, 120),
      viaCode: x.via.value ? placeCode(x.via.value, null, mode) : null,
      unit,
      equipment,
      priceMinor: toMinor(x.price.value, currency),
      currency,
      minChargeMinor:
        x.minCharge.value !== null && x.minCharge.value > 0 ? toMinor(x.minCharge.value, currency) : null,
      transitDays:
        x.transitDays.value !== null && Number.isInteger(x.transitDays.value) && x.transitDays.value > 0
          ? x.transitDays.value
          : null,
      validFrom: isoOrNull(x.validFrom.value),
      validTo: isoOrNull(x.validTo.value),
      partyName: x.party.value?.trim().slice(0, 120) || null,
      surcharges,
      confidence: Math.max(0, Math.min(1, confidence)),
      evidence,
    },
  };
}

/**
 * What makes two observations the same price (05 `rate_observations.dedupe_key`, hashed by the caller):
 * the same kind, lane, equipment or unit, price and currency, on the same day, from the same email. The
 * email is named by its Message-ID when it has one, so the same email imported twice (a backfill and an
 * upload, or forwarded twice) is stored once.
 */
export function dedupeMaterial(input: {
  tenantId: string;
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  originText: string;
  destinationCode: string | null;
  destinationText: string;
  equipment: string | null;
  unit: RateUnit;
  priceMinor: number;
  currency: string;
  observedOn: string;
  sourceRef: string;
}): string {
  const place = (code: string | null, text: string) =>
    code ??
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return [
    input.tenantId,
    input.kind,
    input.mode,
    place(input.originCode, input.originText),
    place(input.destinationCode, input.destinationText),
    input.equipment ?? input.unit,
    String(input.priceMinor),
    input.currency,
    input.observedOn,
    input.sourceRef.trim().toLowerCase(),
  ].join('|');
}

// ---------- Which observations may price a lane ----------

export interface ObservationRow {
  id: string;
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  originText: string;
  destinationCode: string | null;
  destinationText: string;
  viaCode: string | null;
  unit: RateUnit;
  equipment: string | null;
  priceMinor: number;
  currency: string;
  surcharges: Surcharge[];
  minChargeMinor: number | null;
  transitDays: number | null;
  validFrom: string | null;
  validTo: string | null;
  organizationId: string | null;
  organizationName: string | null;
  carrierName: string | null;
  /** The message date. */
  observedAt: Date;
  /** The observed date in the tenant's time zone (YYYY-MM-DD). */
  observedOn: string;
  sourceMessageId: string;
  sourceSubject: string | null;
  sourceKind: ObservationSourceKind;
  confidence: number;
  status: ObservationStatus;
}

export interface MemoryQuery {
  mode: Mode;
  originCode: string;
  destinationCode: string;
  /** YYYY-MM-DD, the cargo's ready date. */
  readyDate: string;
  /** YYYY-MM-DD, today in the tenant's time zone. */
  today: string;
  maxAgeDays: number;
  /** 06 §8.3 "accepted": below it an observation is shown but never used. */
  accepted: number;
  /** FCL: the container unit priced. */
  unit?: RateUnit;
}

const inGroup = (code: string | null, wanted: string, groups: LocationGroups) =>
  code !== null && (code === wanted || (groups[wanted] ?? []).includes(code));

/** Fresh enough, confident enough, not dismissed, and valid on the ready date when its validity is known. */
export function isUsable(o: ObservationRow, q: Omit<MemoryQuery, 'originCode' | 'destinationCode'>): boolean {
  if (o.status === 'dismissed') return false;
  if (o.confidence < q.accepted) return false;
  if (o.mode !== q.mode) return false;
  if (q.unit !== undefined && o.unit !== q.unit) return false;
  if (o.observedOn < addDays(q.today, -q.maxAgeDays)) return false;
  if (o.validTo !== null && o.validTo < q.readyDate) return false;
  if (o.validFrom !== null && o.validFrom > q.readyDate) return false;
  return true;
}

/**
 * The observations that fit a lane (02 §3.6 step 6, second source): exact codes first, then location
 * groups (only when nothing exact fits), each usable, ranked by `rankObservations`.
 */
export function laneObservations<T extends ObservationRow>(
  rows: T[],
  q: MemoryQuery,
  groups: LocationGroups = {},
): T[] {
  const usable = rows.filter((o) => isUsable(o, q));
  const exact = usable.filter(
    (o) => o.originCode === q.originCode && o.destinationCode === q.destinationCode,
  );
  const lane =
    exact.length > 0
      ? exact
      : usable.filter(
          (o) =>
            inGroup(o.originCode, q.originCode, groups) &&
            inGroup(o.destinationCode, q.destinationCode, groups),
        );
  return rankObservations(lane);
}

/**
 * Bought before sold (a partner's price is a cost; a sent quote already carries a margin), newest first,
 * then the partner the tenant used most on the lane, then the id so the order never wobbles.
 */
export function rankObservations<T extends ObservationRow>(rows: T[]): T[] {
  const uses = new Map<string, number>();
  for (const o of rows)
    if (o.organizationId) uses.set(o.organizationId, (uses.get(o.organizationId) ?? 0) + 1);
  return [...rows].sort(
    (a, b) =>
      (a.kind === 'bought' ? 0 : 1) - (b.kind === 'bought' ? 0 : 1) ||
      b.observedAt.getTime() - a.observedAt.getTime() ||
      (uses.get(b.organizationId ?? '') ?? 0) - (uses.get(a.organizationId ?? '') ?? 0) ||
      a.id.localeCompare(b.id),
  );
}

/**
 * The observation a quote may be priced from: only a bought price is a cost. A sold price is what the
 * forwarder charged, margin included, so pricing on it would add a second margin (B202): it is context only.
 */
export function pricingObservation<T extends ObservationRow>(ranked: T[]): T | null {
  return ranked.find((o) => o.kind === 'bought' && PRICED_BY[o.mode].includes(o.unit)) ?? null;
}

/**
 * The units a mode's quantity charges correctly: an air "all-in" total was for another weight, an LCL
 * price per kg is not per W/M. A remembered price in another unit stays context, never a rate.
 */
const PRICED_BY: Record<Mode, readonly RateUnit[]> = {
  air: ['per_kg'],
  sea_lcl: ['per_wm', 'per_cbm'],
  sea_fcl: ['per_20', 'per_40', 'per_40hc'],
  road: ['per_shipment', 'per_kg'],
};

/**
 * A bought observation as a rate the pricing engine reads (one band from 0, its minimum and surcharges).
 * Without a stated validity it is valid from the day it was seen until it is too old to use, so the quote's
 * validity never outlives the memory it came from.
 */
export function observationRate(o: ObservationRow, maxAgeDays: number): RateRow {
  return {
    id: o.id,
    mode: o.mode,
    originCode: o.originCode ?? '',
    destinationCode: o.destinationCode ?? '',
    viaCode: o.viaCode,
    carrierName: o.carrierName ?? o.organizationName,
    service: o.viaCode ? 'transshipment' : 'direct',
    transitDays: o.transitDays,
    unit: o.unit,
    breaks: [{ minQty: 0, priceMinor: o.priceMinor }],
    minChargeMinor: o.minChargeMinor,
    currency: o.currency,
    surcharges: o.surcharges,
    validFrom: o.validFrom ?? o.observedOn,
    validTo: o.validTo ?? addDays(o.observedOn, maxAgeDays),
    sheetName: 'Rate memory',
  };
}

// ---------- In words ----------

const UNIT_SHORT: Record<RateUnit, string> = {
  per_kg: 'kg',
  per_cbm: 'cbm',
  per_wm: 'W/M',
  per_20: '20GP',
  per_40: '40GP',
  per_40hc: '40HC',
  per_shipment: 'shipment',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-10-09" → "9 Oct". */
export const shortDay = (date: string) =>
  `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** "USD 2,840/40HC", "USD 4.10/kg", "AED 5,816" (a sent quote's all-in total). */
export function observationPrice(
  o: Pick<ObservationRow, 'priceMinor' | 'currency' | 'unit' | 'equipment'>,
): string {
  const money = formatMoney(o.priceMinor, o.currency);
  if (o.unit === 'per_shipment') return money;
  return `${money}/${o.equipment ?? UNIT_SHORT[o.unit]}`;
}

/** A quote number in a subject ("Re: Q-1180 Air DXB → FRA"). */
export function quoteNumberIn(subject: string | null): string | null {
  return /\bQ-\d{3,6}\b/.exec(subject ?? '')?.[0] ?? null;
}

/**
 * The approval's context lines when a sheet rate priced the quote (the price does not change):
 * "Last quoted to this customer: AED 5,816 on 9 Oct (Q-1180)" and
 * "Last partner rate on this lane: Sino Bridge USD 2,840/40HC, emailed 12 Oct, valid to 31 Oct".
 */
export function memoryContextLines(ranked: ObservationRow[], customerId: string | null): string[] {
  const lines: string[] = [];
  const sold = customerId
    ? [...ranked]
        .filter((o) => o.kind === 'sold' && o.organizationId === customerId)
        .sort((a, b) => b.observedAt.getTime() - a.observedAt.getTime())[0]
    : undefined;
  if (sold) {
    const ref = quoteNumberIn(sold.sourceSubject);
    lines.push(
      `Last quoted to this customer: ${observationPrice(sold)} on ${shortDay(sold.observedOn)}${ref ? ` (${ref})` : ''}`,
    );
  }
  const bought = pricingObservation(ranked);
  if (bought) lines.push(`Last partner rate on this lane: ${partnerPhrase(bought)}`);
  return lines;
}

/** "Sino Bridge USD 2,840/40HC, emailed 12 Oct, valid to 31 Oct". */
export function partnerPhrase(o: ObservationRow): string {
  const who = o.organizationName ?? o.carrierName;
  return [
    `${who ? `${who} ` : ''}${observationPrice(o)}`,
    `emailed ${shortDay(o.observedOn)}`,
    o.validTo ? `valid to ${shortDay(o.validTo)}` : 'no validity given',
  ].join(', ');
}

/** The banner on a quote priced from memory (02 §3.6b). */
export function memoryBanner(o: ObservationRow): string {
  const who = o.organizationName ?? o.carrierName ?? 'a partner';
  const validity = o.validTo ? `valid to ${shortDay(o.validTo)}` : 'no validity given';
  return `Price from rate memory: ${who}, ${shortDay(o.observedOn)}, ${validity}. Confirm it is still valid before sending`;
}

// ---------- Scoring an extraction against an answer key (shadow-run:check) ----------

export interface KeyObservation {
  kind: ObservationKind;
  mode: Mode;
  originCode: string | null;
  destinationCode: string | null;
  equipment: string | null;
  unit: RateUnit;
  priceMinor: number;
  currency: string;
  sourceMessageId: string;
  sourceKind: ObservationSourceKind;
}

export interface SourceKindScore {
  sourceKind: ObservationSourceKind;
  expected: number;
  found: number;
  matched: number;
  precision: number;
  recall: number;
}

export interface KeyScore {
  overall: { expected: number; found: number; matched: number; precision: number; recall: number };
  bySourceKind: SourceKindScore[];
  misses: KeyObservation[];
  falsePositives: KeyObservation[];
}

/** Same price: same email, kind, mode, lane codes, container or unit, currency, and price within 0.5%. */
export function sameObservation(a: KeyObservation, b: KeyObservation): boolean {
  const unitOf = (o: KeyObservation) => o.equipment ?? o.unit;
  return (
    a.sourceMessageId === b.sourceMessageId &&
    a.kind === b.kind &&
    a.mode === b.mode &&
    a.originCode === b.originCode &&
    a.destinationCode === b.destinationCode &&
    unitOf(a) === unitOf(b) &&
    a.currency === b.currency &&
    Math.abs(a.priceMinor - b.priceMinor) <= Math.max(1, Math.abs(b.priceMinor) * 0.005)
  );
}

const ratio = (n: number, d: number) => (d === 0 ? 1 : n / d);

/** Precision and recall overall and per source kind (each found item matches at most one expected one). */
export function scoreObservations(expected: KeyObservation[], found: KeyObservation[]): KeyScore {
  const used = new Set<number>();
  const matchedFound = new Set<number>();
  found.forEach((f, i) => {
    const j = expected.findIndex((e, k) => !used.has(k) && sameObservation(f, e));
    if (j >= 0) {
      used.add(j);
      matchedFound.add(i);
    }
  });
  const kinds = [...new Set([...expected, ...found].map((o) => o.sourceKind))].sort();
  const bySourceKind = kinds.map((sourceKind) => {
    const e = expected.filter((o) => o.sourceKind === sourceKind).length;
    const f = found.filter((o) => o.sourceKind === sourceKind).length;
    const mExpected = expected.filter((o, k) => o.sourceKind === sourceKind && used.has(k)).length;
    const mFound = found.filter((o, i) => o.sourceKind === sourceKind && matchedFound.has(i)).length;
    return {
      sourceKind,
      expected: e,
      found: f,
      matched: mExpected,
      precision: ratio(mFound, f),
      recall: ratio(mExpected, e),
    };
  });
  return {
    overall: {
      expected: expected.length,
      found: found.length,
      matched: used.size,
      precision: ratio(matchedFound.size, found.length),
      recall: ratio(used.size, expected.length),
    },
    bySourceKind,
    misses: expected.filter((_, k) => !used.has(k)),
    falsePositives: found.filter((_, i) => !matchedFound.has(i)),
  };
}

// ---------- Past emails: direction and threads ----------

/**
 * Whether a past email was sent by the forwarder or to them: the folder it was saved from decides (a Sent
 * folder is outbound, an Inbox inbound unless the forwarder sent it); without one, a sender at one of the
 * tenant's own addresses or domains sent it. A colleague's forward found in the Inbox stays inbound (it is
 * unwrapped to the customer).
 */
export function historyDirection(input: {
  folder: 'inbox' | 'sent' | null;
  fromAddress: string | null;
  ownAddresses: ReadonlySet<string>;
  ownDomains: ReadonlySet<string>;
  subject?: string | null;
}): 'inbound' | 'outbound' {
  if (input.folder === 'sent') return 'outbound';
  const from = input.fromAddress?.trim().toLowerCase() ?? '';
  const own = from !== '' && (input.ownAddresses.has(from) || input.ownDomains.has(from.split('@')[1] ?? ''));
  // In the Inbox, the forwarder's own email is theirs unless it forwards someone else's: a quote they
  // copied to themselves or a sales@ list is a price they sold, never a partner's cost.
  if (input.folder === 'inbox')
    return own && !FORWARD_SUBJECT.test(input.subject ?? '') ? 'outbound' : 'inbound';
  return own ? 'outbound' : 'inbound';
}

const FORWARD_SUBJECT = /^\s*(fwd?|fw|tr|wg|إعادة توجيه)\s*:/i;

const firstId = (value: string | null | undefined) =>
  /<[^<>\s]+>/.exec(value ?? '')?.[0]?.toLowerCase() ?? null;

/**
 * One id for a whole conversation of past emails: the first Message-ID in References (the thread's
 * root), else In-Reply-To, else the message's own id. A reply and the request it answers then share it.
 */
export function threadRootOf(input: {
  references?: string | null;
  inReplyTo?: string | null;
  messageId?: string | null;
}): string | null {
  return firstId(input.references) ?? firstId(input.inReplyTo) ?? firstId(input.messageId);
}

// ---------- Which past emails are read for prices ----------

const PRICE =
  /\b(USD|AED|EUR|SAR|GBP|CNY|RMB|INR|OMR|QAR|KWD|BHD|JPY|DHS?)\s?\d|\d[\d,.]*\s?(USD|AED|EUR|SAR|GBP|INR|OMR|QAR|KWD|BHD)\b|[$€£]\s?\d|درهم|دولار|ريال/i;
const SHEET = /\.(xlsx|xls|csv)$/i;
const QUOTE_FILE = /\.(pdf|xlsx|xls|csv|docx)$/i;
/**
 * Classes whose emails never carry a partner's price: a request, a booking, a status, documents, an invoice,
 * a complaint or a payment. A "customer query" is not among them: from a sender Marsa does not know yet (a
 * first import), a partner's rate reply can read like one, and the extractor tells them apart.
 */
const NO_PRICES = new Set([
  'quote_request',
  'booking',
  'shipment_update',
  'document_submission',
  'supplier_invoice',
  'complaint',
  'payment',
]);

/**
 * Whether a past email is worth reading for prices (each read is an AI call): it shows a currency amount
 * or carries a quote or rate file. Outbound, that is enough (a sent quote). Inbound, it must also come
 * from a partner or carrier, or be classified as a rate reply or something unsorted, never as a
 * customer's request, booking or query.
 */
export function observeCandidate(input: {
  direction: 'inbound' | 'outbound';
  classification: string | null;
  senderKind: 'customer' | 'partner' | 'carrier' | 'unknown';
  text: string;
  attachmentNames: string[];
}): boolean {
  const priced = PRICE.test(input.text) || input.attachmentNames.some((n) => QUOTE_FILE.test(n));
  if (!priced) return false;
  if (input.direction === 'outbound') return true;
  if (input.senderKind === 'partner' || input.senderKind === 'carrier') return true;
  if (input.senderKind === 'customer') return false;
  if (input.classification && NO_PRICES.has(input.classification))
    return input.attachmentNames.some((n) => SHEET.test(n));
  return true;
}

/**
 * Where a price was seen, in code's words: a sent quote (body or attachment), a rate sheet attached by a
 * partner or carrier, a reply to the forwarder's own request ("RE:" or In-Reply-To), or an offer they sent
 * unasked (a co-loader's weekly service, a carrier's bulletin).
 */
export function sourceKindFor(input: {
  kind: ObservationKind;
  foundIn: 'body' | 'attachment';
  attachmentIsSheet: boolean;
  isReply: boolean;
}): ObservationSourceKind {
  if (input.kind === 'sold')
    return input.foundIn === 'attachment' ? 'sent_quote_attachment' : 'sent_quote_email';
  if (input.foundIn === 'attachment' && input.attachmentIsSheet) return 'rate_sheet_attachment';
  return input.isReply ? 'partner_reply' : 'carrier_offer';
}

/** A reply: In-Reply-To set, or a subject that starts with RE:/AW:/رد: (forwards are not replies). */
export function isReplyEmail(subject: string | null, inReplyTo: string | null | undefined): boolean {
  return Boolean(inReplyTo?.trim()) || /^\s*(re|aw|sv|رد)\s*:/i.test(subject ?? '');
}

// ---------- Import progress ----------

/**
 * An import stores its emails first; each is then read for prices one job at a time, which is most of the
 * wait. It is done only when every stored email has been read, so "Done" never shows over a few found
 * prices with most still to come. With no email read for this long, the reading is taken as stopped
 * (a job that gave up) rather than shown as working for ever.
 */
export const IMPORT_STALL_MINUTES = 15;

export interface ImportProgressInput {
  status: ImportStatus;
  messagesStored: number;
  /** Emails of the import not yet read for prices. */
  pending: number;
  finishedAt: Date | null;
  /** When the latest email of the import was read for prices. */
  lastReadAt: Date | null;
  /** When the import row last moved (a page of emails stored). */
  updatedAt?: Date | null;
}

/**
 * Reading the export itself with no page stored for this long: its job gave up after its retries (a
 * mailbox that kept refusing, a file that crashed the reader), and no state of ours would say so.
 */
export const IMPORT_READ_STALL_MINUTES = 30;

export type ImportProgress =
  | { state: 'reading_emails' | 'done' | 'failed' }
  | { state: 'reading_prices' | 'stalled'; read: number; total: number };

export function importProgress(input: ImportProgressInput, now: Date): ImportProgress {
  if (input.status === 'running')
    return input.updatedAt && now.getTime() - input.updatedAt.getTime() > IMPORT_READ_STALL_MINUTES * 60_000
      ? { state: 'failed' }
      : { state: 'reading_emails' };
  if (input.status === 'failed') return { state: 'failed' };
  if (input.pending <= 0) return { state: 'done' };
  const total = input.messagesStored;
  const read = Math.max(0, total - input.pending);
  const last = Math.max(input.lastReadAt?.getTime() ?? 0, input.finishedAt?.getTime() ?? 0);
  const stalled = now.getTime() - last > IMPORT_STALL_MINUTES * 60_000;
  return { state: stalled ? 'stalled' : 'reading_prices', read, total };
}

export function importProgressText(progress: ImportProgress): string {
  switch (progress.state) {
    case 'reading_emails':
      return 'Reading emails';
    case 'reading_prices':
      return `Reading prices · ${progress.read} of ${progress.total}`;
    case 'done':
      return 'Done';
    case 'failed':
      return 'Stopped';
    case 'stalled':
      return `Stopped · ${progress.read} of ${progress.total} read`;
  }
}

/** Whether a page should keep refreshing, and whether a shadow run would miss prices still to come. */
export function importsInProgress(rows: readonly ImportProgressInput[], now: Date): boolean {
  return rows.some((r) => {
    const { state } = importProgress(r, now);
    return state === 'reading_emails' || state === 'reading_prices';
  });
}
