import type { Mode, Weekday } from '../enums';
import { laneDirection, resolveLocation } from '../locations';
import { stripQuotedHistory } from '../ref-extract';
import { addDays, weekdayOf } from '../time';
import { lbsToKg, pieceCm, type Piece } from './chargeable';
import type { RateUnit } from './rates';

// From what the customer wrote to what pricing needs (02 §3.6 steps 3–5): units converted, places
// resolved, the questions to ask when something required is missing, the reasons a person must price it,
// and the assumptions the reply states ("ready date not given: priced for Thu 29 Oct").

export interface RequestFacts {
  mode: Mode | 'unknown' | null;
  origin: string | null;
  destination: string | null;
  incoterm: string | null;
  pieces: number | null;
  dimensions: Array<{
    l: number | null;
    w: number | null;
    h: number | null;
    unit: 'cm' | 'm' | 'in' | null;
    qty: number | null;
  }>;
  grossWeight: number | null;
  grossWeightUnit: 'kg' | 'lb' | 't' | null;
  grossWeightIsPerPiece: boolean;
  volumeCbm: number | null;
  containers: Array<{ type: string | null; count: number | null }>;
  isHazardous: 'yes' | 'no' | 'unknown' | null;
  temperatureControlled: 'yes' | 'no' | 'unknown' | null;
  /** A UN number the customer wrote ("UN3480"): dangerous goods whatever the model concluded. */
  unNumber?: string | null;
  /** YYYY-MM-DD, "asap" or null. */
  readyDate: string | null;
}

/**
 * Words that mean dangerous goods in a request, checked by code as well as by the model (02 §3.6 step 2).
 * B228 adds what a Dubai air desk ships every week (perfume, batteries, aerosols, paint) and Arabic words;
 * its review the words people write (EDP, powerbanks, lighters) and gas cylinders only, so a "cylinder
 * head" stays an auto part. Arabic has no `\b` in JavaScript, so those are plain phrases, written as the
 * text is normalised for them (ا for إأآ, ه for ة). Each match is a person's check, not a verdict.
 */
const HAZARD_WORDS = new RegExp(
  [
    String.raw`\bUN[- ]?\d{4}\b`,
    String.raw`\blithium\b`,
    String.raw`\bli-?ion\b`,
    String.raw`\bdangerous goods\b`,
    String.raw`\bDGR?\b`,
    String.raw`\bhazardous\b`,
    String.raw`\bhazmat\b`,
    String.raw`\bflammable\b`,
    String.raw`\bIMO class\b`,
    String.raw`\bIMDG\b`,
    String.raw`\bclass [1-9](\.\d)?\b`,
    String.raw`\bMSDS\b`,
    String.raw`\bSDS\b`,
    String.raw`\bperfumes?\b`,
    String.raw`\bparfums?\b`,
    String.raw`\beau de (toilette|cologne)\b`,
    String.raw`\bcolognes?\b`,
    String.raw`\bEDP\b`,
    String.raw`\bfragrances?\b`,
    String.raw`\boud oil\b`,
    String.raw`\bbody sprays?\b`,
    String.raw`\bdeodorants?\b`,
    String.raw`\bnail polish\b`,
    String.raw`\bhand saniti[sz]ers?\b`,
    String.raw`\blighters?\b`,
    String.raw`\bbatter(y|ies)\b`,
    String.raw`\bpower ?banks?\b`,
    String.raw`\be-?cig(arette)?s?\b`,
    String.raw`\bvapes?\b`,
    String.raw`\baerosols?\b`,
    String.raw`\bpaints?\b`,
    String.raw`\bdry ice\b`,
    String.raw`\bmagnet(s|ised|ized)?\b`,
    String.raw`\b(gas|oxygen|co2|nitrogen|argon|helium|acetylene|lpg|propane|refrigerant) cylinders?\b`,
    String.raw`\bcompressed gas\b`,
    String.raw`\bcorrosive\b`,
    String.raw`\bexplosives?\b`,
    String.raw`\bfireworks?\b`,
    String.raw`\btoxic\b`,
    String.raw`\bradioactive\b`,
    'مواد خطره',
    'بضائع خطره',
    'قابل للاشتعال',
    'قابله للاشتعال',
    'بطاريات',
    'بطاريه',
    'ليثيوم',
    'عطور',
    'عطر',
    'بخاخ',
    'دهان',
    'طلاء',
  ].join('|'),
  'gi',
);

/** "non-DG", "non-hazardous", "not dangerous goods", "no batteries": the word is there to say it isn't. */
const NEGATED = /\b(non|not|no|without)[\s-]*$/i;

/**
 * The first dangerous-goods word of the request as the customer wrote it, null when there is none. Read
 * without quoted history (an old reply's "rates exclude DG" is not this request) and with Arabic letters
 * normalised one for one, so the match is cut from the original text at the same place.
 */
export function hazardWordIn(requestText: string): string | null {
  const [subject = '', ...body] = requestText.split('\n');
  const text = `${subject}\n${stripQuotedHistory(body.join('\n'), { subject })}`;
  const normal = text.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه');
  for (const m of normal.matchAll(HAZARD_WORDS)) {
    if (NEGATED.test(normal.slice(Math.max(0, m.index - 12), m.index))) continue;
    return text.slice(m.index, m.index + m[0].length);
  }
  return null;
}

export interface PricingRequest {
  mode: Mode;
  originCode: string;
  destinationCode: string;
  direction: 'export' | 'import' | 'cross_trade';
  incoterm: string | null;
  pieces: Piece[];
  pieceCount: number | null;
  grossKg: number | null;
  volumeCbm: number | null;
  containers: Array<{ type: string; count: number; unit: RateUnit }>;
  readyDate: string;
}

export interface MissingItem {
  field: string;
  why: string;
}

export type SpecialCargoKind = 'dg' | 'oog' | 'reefer' | 'project';

/** Cargo no sheet rate fits (B257): suppliers are asked for a fresh price when procurement is on. */
export interface SpecialCargo {
  kind: SpecialCargoKind;
  /** The hand-over reason in words ("Hazardous cargo (UN1263)"). */
  label: string;
}

export interface PreparedRequest {
  request: PricingRequest | null;
  missing: MissingItem[];
  /** Why a person prices it (02 §3.6 step 4), or null. */
  handToPerson: string | null;
  /** Set when the hand-over is for the cargo itself (DG, out of gauge, reefer, project), B257. */
  special: SpecialCargo | null;
  assumptions: string[];
}

const PROJECT_WORDS =
  /\b(project cargo|break\s*-?bulk|heavy[\s-]?lift|out[\s-]of[\s-]gauge|oog|over[\s-]?dimensional|odc|out[\s-]?of[\s-]?gauge)\b/i;

/** "project cargo", "breakbulk", "heavy lift", "OOG" in the request as written, or null. */
export function projectWordIn(requestText: string): string | null {
  const [subject = '', ...body] = requestText.split('\n');
  const text = `${subject}\n${stripQuotedHistory(body.join('\n'), { subject })}`;
  const m = PROJECT_WORDS.exec(text);
  return m ? m[0] : null;
}

/**
 * The hand-over reason when it is the cargo itself (B257); a place not recognised, a destination or a
 * customer priced by hand stays with a person.
 */
export function specialCargoOf(hand: string | null): SpecialCargo | null {
  if (!hand) return null;
  const kind: SpecialCargoKind | null = /^(Hazardous|Possibly hazardous)/.test(hand)
    ? 'dg'
    : hand.startsWith('Temperature-controlled')
      ? 'reefer'
      : /^(Oversize piece|Special equipment)/.test(hand)
        ? 'oog'
        : hand.startsWith('Project cargo')
          ? 'project'
          : null;
  return kind ? { kind, label: hand } : null;
}

export interface DgDetails {
  unNumber: { value: string | null; source: string | null };
  dgClass: { value: string | null; source: string | null };
  packingGroup: { value: string | null; source: string | null };
}

/**
 * The dangerous-goods details as the customer wrote them (B257): "UN 1263", "Class 3" / "IMO 3" / "IMDG
 * 3", "PG II" / "packing group 2". Read by code from the text, each with the words it came from, so a
 * supplier is told exactly what the customer said and nothing else.
 */
export function dgDetailsIn(requestText: string, extractedUn: string | null = null): DgDetails {
  const un = /\bUN[\s-]?(\d{4})\b/i.exec(requestText);
  const cls =
    /\b(?:dg\s*class|hazard\s*class|imo\s*class|imdg\s*class|class|imo|imdg)[\s:#-]*(\d(?:\.\d)?)(?![\d.])/i.exec(
      requestText,
    );
  const pg = /\b(?:pg|packing\s*group|pkg\s*grp)[\s:#-]*(iii|ii|i|[123])\b/i.exec(requestText);
  const roman = (v: string) => ({ '1': 'I', '2': 'II', '3': 'III' })[v] ?? v.toUpperCase();
  const unValue = un
    ? `UN${un[1]}`
    : extractedUn
      ? extractedUn.toUpperCase().replace(/^UN[\s-]?/, 'UN')
      : null;
  return {
    unNumber: { value: unValue, source: un ? un[0] : null },
    dgClass: { value: cls ? cls[1]! : null, source: cls ? cls[0] : null },
    packingGroup: { value: pg ? roman(pg[1]!) : null, source: pg ? pg[0] : null },
  };
}

/**
 * What suppliers need that the customer did not give (B257): asked once before the rate requests go out
 * (the pricing fields are asked by `prepareRequest` already). DG needs its UN number and class; every
 * request its ready date and incoterm; FCL its weight; out-of-gauge cargo its sizes.
 */
export function supplierNeeds(input: {
  special: SpecialCargo | null;
  dg: DgDetails | null;
  readyDateGiven: boolean;
  incoterm: string | null;
  mode: Mode;
  grossKg: number | null;
  hasDimensions: boolean;
}): MissingItem[] {
  const out: MissingItem[] = [];
  if (input.special?.kind === 'dg') {
    if (!input.dg?.unNumber.value)
      out.push({ field: 'UN number', why: 'carriers accept dangerous goods by UN number' });
    if (!input.dg?.dgClass.value)
      out.push({ field: 'DG class', why: 'the class decides which carriers and vessels can take it' });
  }
  if (!input.readyDateGiven)
    out.push({ field: 'ready date', why: 'suppliers price for a sailing or flight date' });
  if (!input.incoterm) out.push({ field: 'incoterm', why: 'it says which charges are ours to quote' });
  if (input.mode === 'sea_fcl' && input.grossKg === null)
    out.push({ field: 'total weight', why: 'carriers check the payload per container' });
  if ((input.special?.kind === 'oog' || input.special?.kind === 'project') && !input.hasDimensions)
    out.push({ field: 'dimensions of each piece', why: 'out-of-gauge cargo is priced on its size' });
  return out;
}

const UNIT_OF: Array<[RegExp, RateUnit]> = [
  [/^40\s*(hc|hq|high\s*cube)/i, 'per_40hc'],
  [/^40/i, 'per_40'],
  [/^20/i, 'per_20'],
];

/** The rate unit of a container type ("40HC" → per_40hc, "20ft" → per_20), or null when unknown. */
export function containerUnit(type: string): RateUnit | null {
  const t = type.replace(/['′’\s-]/g, '').replace(/ft|foot|feet|قدم/gi, '');
  return UNIT_OF.find(([re]) => re.test(t))?.[1] ?? null;
}

const REEFER = /rf|reefer|rh/i;
/** Open top, flat rack, tank, platform and 45′: a dry container's rate is not their price. */
const SPECIAL = /^45|ot$|opentop|fr$|flatrack|tank|tk$|platform|pl$/i;

/** "Sunday", "on sun", "this Sunday" → the next Sunday after `today`; anything else (a date, "next week") null. */
export function weekdayDate(text: string | null, today: string): string | null {
  const m = /^\s*(?:on |this |coming )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?\s*$/i.exec(text ?? '');
  if (!m) return null;
  const want = m[1]!.toLowerCase();
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, i);
    if (weekdayOf(d) === want) return d;
  }
  return null;
}

/** The next working day after `today` ("ready ASAP" and dates in the past are priced for it). */
export function nextWorkingDay(today: string, workingDays: Weekday[]): string {
  let d = addDays(today, 1);
  for (let i = 0; i < 7 && !workingDays.includes(weekdayOf(d)); i++) d = addDays(d, 1);
  return d;
}

const KG: Record<'kg' | 'lb' | 't', (v: number) => number> = {
  kg: (v) => v,
  lb: lbsToKg,
  t: (v) => v * 1000,
};
const round2 = (v: number) => Math.round(v * 100) / 100;

/** "24 tons per container", "26 t per box", "each 40HC 22 t", "19 t each" (tonnes each are boxes; B282). */
const PER_CONTAINER =
  /\b(per|each|a|every|\/)\s*(container|cntr|ctnr|box|unit|20['′’]?|40['′’]?(hc|gp|dv)?|40hc|20gp|40gp)\b|\beach\s+(container|box|40hc|20gp|40gp)\b|\d\s*(t|tons?|tonnes?|mt)\s+each\b/i;

export function prepareRequest(
  facts: RequestFacts,
  ctx: {
    today: string;
    workingDays: Weekday[];
    maxPieceCm: { l: number; w: number; h: number };
    /** Destinations always priced by a person (UN/LOCODEs). */
    manualDestinations?: string[];
    /** The customer is flagged "always manual". */
    alwaysManual?: boolean;
    /** The request's own words, scanned for dangerous-goods terms. */
    requestText?: string;
    formatDate: (date: string) => string;
  },
): PreparedRequest {
  const missing: MissingItem[] = [];
  const assumptions: string[] = [];
  let hand: string | null = null;
  let standIn = false;

  const mode = facts.mode && facts.mode !== 'unknown' ? facts.mode : null;
  if (!mode) missing.push({ field: 'transport mode', why: 'air, sea or road changes the price' });
  if (!facts.origin) missing.push({ field: 'origin', why: 'where the cargo is collected' });
  if (!facts.destination) missing.push({ field: 'destination', why: 'where the cargo goes' });
  const originCode = mode && facts.origin ? resolveLocation(facts.origin, mode) : null;
  const destinationCode = mode && facts.destination ? resolveLocation(facts.destination, mode) : null;
  if (mode && facts.origin && !originCode) hand = `Location not recognised: ${facts.origin}`;
  if (mode && facts.destination && !destinationCode) hand ??= `Location not recognised: ${facts.destination}`;

  // Pieces, sizes and weight.
  // A size of zero or less is no size: the customer is asked again.
  const sized = facts.dimensions.filter(
    (d) => d.l !== null && d.w !== null && d.h !== null && d.l > 0 && d.w > 0 && d.h > 0,
  );
  const pieces: Piece[] = sized.map((d) => ({
    l: d.l!,
    w: d.w!,
    h: d.h!,
    unit: d.unit ?? 'cm',
    qty: d.qty !== null && d.qty > 0 ? d.qty : sized.length === 1 ? (facts.pieces ?? 1) : 1,
  }));
  const pieceCount = facts.pieces ?? (pieces.length ? pieces.reduce((s, p) => s + p.qty, 0) : null);
  let grossKg: number | null = null;
  if (facts.grossWeight !== null && facts.grossWeight > 0) {
    const kg = KG[facts.grossWeightUnit ?? 'kg'](facts.grossWeight);
    // B282: "24 tons per container" on an FCL request is per container: the containers are the count.
    // Only when the request says so: "12 kg per carton" on an FCL request is still per piece.
    const saysPerContainer = PER_CONTAINER.test(ctx.requestText ?? '');
    const containerCount =
      mode === 'sea_fcl' && saysPerContainer
        ? facts.containers.reduce((n, c) => n + (c.count !== null && c.count > 0 ? c.count : 1), 0)
        : 0;
    if (facts.grossWeightIsPerPiece) {
      if (pieceCount === null && containerCount > 0) grossKg = round2(kg * containerCount);
      else if (pieceCount === null)
        missing.push({ field: 'number of pieces', why: 'the weight was given per piece' });
      else grossKg = round2(kg * pieceCount);
    } else grossKg = round2(kg);
  }
  const containers: PricingRequest['containers'] = [];
  if (mode === 'sea_fcl') {
    if (facts.containers.length === 0)
      missing.push({ field: 'container type and number', why: 'FCL is priced per container' });
    for (const c of facts.containers) {
      const unit = c.type ? containerUnit(c.type) : null;
      // Special equipment and reefers stay in the list (suppliers are told what is needed, B257); the
      // hand-over keeps them from being priced at a dry container's rate.
      if (c.type && SPECIAL.test(c.type.replace(/['′’\s-]/g, ''))) {
        hand ??= `Special equipment (${c.type}): priced by a person`;
        containers.push({ type: c.type, count: c.count ?? 1, unit: unit ?? 'per_40' });
      } else if (!c.type || !unit)
        missing.push({ field: 'container type', why: '20′, 40′ or 40′ high cube changes the price' });
      else if (REEFER.test(c.type)) {
        hand ??= 'Temperature-controlled cargo';
        containers.push({ type: c.type, count: c.count ?? 1, unit });
      } else containers.push({ type: c.type, count: c.count ?? 1, unit });
    }
  } else if (mode) {
    if (grossKg === null && !facts.grossWeightIsPerPiece)
      missing.push({ field: 'total weight', why: 'needed for the chargeable weight' });
    // Sizes give the volume; a stated volume stands in for them, except a truck priced per truck. The
    // stand-in piece is only arithmetic, so it is never "oversize".
    if (pieces.length === 0 && facts.volumeCbm !== null && facts.volumeCbm > 0 && mode === 'air') {
      pieces.push({ l: 100, w: 100, h: round2(facts.volumeCbm * 100), qty: 1, unit: 'cm' });
      standIn = true;
    }
    if (pieces.length === 0 && facts.volumeCbm === null && mode !== 'road') {
      missing.push({ field: 'dimensions of each piece', why: 'the price depends on the volume' });
    }
  }

  // People price these (02 §3.6 step 4), or suppliers are asked for a fresh price (B257).
  if (facts.isHazardous === 'yes') hand = 'Hazardous cargo';
  else if (facts.unNumber) hand = `Hazardous cargo (${facts.unNumber.toUpperCase()})`;
  else {
    const word = ctx.requestText ? hazardWordIn(ctx.requestText) : null;
    if (word) hand = `Possibly hazardous: “${word}” in the request`;
  }
  if (facts.temperatureControlled === 'yes') hand ??= 'Temperature-controlled cargo';
  const limits = [ctx.maxPieceCm.l, ctx.maxPieceCm.w, ctx.maxPieceCm.h].sort((a, b) => b - a);
  for (const p of standIn ? [] : pieces) {
    const cm = pieceCm(p);
    const sides = [cm.l, cm.w, cm.h].sort((a, b) => b - a);
    if (sides.some((s, i) => s > limits[i]!)) {
      hand ??= `Oversize piece (${cm.l} × ${cm.w} × ${cm.h} cm)`;
      break;
    }
  }
  const project = ctx.requestText ? projectWordIn(ctx.requestText) : null;
  if (project) hand ??= `Project cargo: “${project}” in the request`;
  if (destinationCode && ctx.manualDestinations?.includes(destinationCode))
    hand ??= 'Destination priced by a person';
  if (ctx.alwaysManual) hand ??= 'This customer is always priced by a person';

  // The ready date: never in the past, ASAP or missing priced for the next working day (edge case 4).
  // Only a real date counts: words the model passed on ("next week") would compare as text with every
  // rate's validity and make them all look expired.
  const iso = facts.readyDate !== null && /^\d{4}-\d{2}-\d{2}$/.test(facts.readyDate);
  // B282: a bare weekday the model passed on ("Sunday", "this Sunday") is the next such day.
  let readyDate = iso ? facts.readyDate : weekdayDate(facts.readyDate, ctx.today);
  if (readyDate === null || readyDate < ctx.today) {
    const was =
      facts.readyDate === 'asap'
        ? 'Ready as soon as possible'
        : readyDate
          ? 'Ready date already past'
          : 'Ready date not given';
    readyDate = nextWorkingDay(ctx.today, ctx.workingDays);
    assumptions.push(`${was}: priced for ${ctx.formatDate(readyDate)}`);
  }

  const complete = mode !== null && originCode !== null && destinationCode !== null && missing.length === 0;
  return {
    request: complete
      ? {
          mode,
          originCode,
          destinationCode,
          direction: laneDirection(originCode, destinationCode),
          incoterm: facts.incoterm?.toUpperCase() ?? null,
          pieces,
          pieceCount,
          grossKg,
          volumeCbm: facts.volumeCbm,
          containers,
          readyDate,
        }
      : null,
    missing,
    handToPerson: hand,
    special: specialCargoOf(hand),
    assumptions,
  };
}
