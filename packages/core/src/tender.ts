import type { Mode } from './enums';
import { convertMinor, marginRuleFor, type FxTable, type MarginRule } from './freight/quote';
import { laneRates, type LocationGroups, type RateRow, type RateUnit } from './freight/rates';
import { resolveLocation } from './locations';

// The Tender Analyst's rules (02 §3.12), all code: lanes read from the customer's sheet through the
// mapping a person confirmed, their locations and equipment normalised, duplicates priced once, the
// tender's margin strategy, gaps with reasons, and the summary of the output.

export const TENDER_FIELDS = [
  'origin',
  'destination',
  'originCountry',
  'destinationCountry',
  'mode',
  'equipment',
  'volume',
  'volumeUnit',
  'currency',
  'transitTime',
  'remarks',
] as const;
export type TenderField = (typeof TENDER_FIELDS)[number];

export interface PriceColumn {
  /** 0-based column index in the sheet. */
  column: number;
  /** A weight band ("+45", "100-300 kg") or an equipment ("40HC") the column prices; null for one price. */
  band: string | null;
}

export interface TenderMapping {
  sheet: string;
  /** 0-based index of the header row. */
  headerRow: number;
  columns: Partial<Record<TenderField, number>>;
  prices: PriceColumn[];
  /** When the sheet has no mode column: the tender's mode. */
  defaultMode: Mode | null;
}

export type GapReason =
  'location_unclear' | 'no_rate' | 'expired_rate' | 'unsupported_equipment' | 'mode_unknown';

export const GAP_TEXT: Record<GapReason, string> = {
  location_unclear: 'Location unclear',
  no_rate: 'No rate for this lane',
  expired_rate: 'Rate expired',
  unsupported_equipment: 'Equipment we do not price',
  mode_unknown: 'Mode not given',
};

/** How a gap lane's note starts once partners were asked for it ("Asked partners (RR-1041) · …"). */
export const ASKED_NOTE = 'Asked partners';

/**
 * A gap partners can price (02 §3.12 step 5): no rate or an expired one, both places and the mode known,
 * not a repeat of another row (that one is asked), and not asked yet. The other gaps need a person.
 */
export function canAskPartners(lane: {
  source: string | null;
  gapReason: string | null;
  originCode: string | null;
  destinationCode: string | null;
  mode: string | null;
  duplicateOfRow: number | null;
  notes: string | null;
}): boolean {
  return (
    lane.source === 'gap' &&
    (lane.gapReason === 'no_rate' || lane.gapReason === 'expired_rate') &&
    Boolean(lane.originCode && lane.destinationCode && lane.mode) &&
    lane.duplicateOfRow === null &&
    !(lane.notes ?? '').startsWith(ASKED_NOTE)
  );
}

export interface TenderLaneDraft {
  /** The sheet row (1-based, as the customer sees it). */
  row: number;
  originText: string;
  destinationText: string;
  /** The country columns some tenders have (a hint for the location, never a location itself). */
  originCountry?: string | null;
  destinationCountry?: string | null;
  mode: Mode | null;
  equipment: string | null;
  volume: number | null;
  volumeUnit: string | null;
  currency: string | null;
  /** The price columns of this row to fill. */
  prices: PriceColumn[];
  remarks: string | null;
}

const cell = (row: unknown[], column: number | undefined) => {
  if (column === undefined) return '';
  const v = row[column];
  return v === null || v === undefined ? '' : String(v).trim();
};

const MODES: Array<[RegExp, Mode]> = [
  [/\b(air|airfreight|air freight|by air)\b/i, 'air'],
  [/\b(lcl|less than container)\b/i, 'sea_lcl'],
  [/\b(fcl|sea|ocean|container)\b/i, 'sea_fcl'],
  [/\b(road|truck|trucking|land|ftl|ltl)\b/i, 'road'],
];

export function modeFrom(text: string, fallback: Mode | null): Mode | null {
  for (const [re, mode] of MODES) if (re.test(text)) return mode;
  return fallback;
}

/** "40' HC", "40 high cube", "40HQ" → "40hc"; "20GP", "20'" → "20"; "40GP"/"40DV" → "40"; else null. */
export function equipmentKey(text: string | null): string | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/['’"\s-]/g, '');
  if (/^(40)(hc|hq|highcube)/.test(t)) return '40hc';
  if (/^40(gp|dv|dc|st|ft|feet|)$/.test(t) || t === '40') return '40';
  if (/^20(gp|dv|dc|st|ft|feet|)$/.test(t) || t === '20') return '20';
  if (/^45(hc|hq)?/.test(t)) return '45hc';
  if (/reefer|rf|rh/.test(t)) return 'reefer';
  return null;
}

/** The lanes of a sheet (02 §3.12 steps 1–2): every data row with an origin and a destination. */
export function lanesFromRows(
  rows: unknown[][],
  rowNumbers: number[],
  mapping: TenderMapping,
): TenderLaneDraft[] {
  const out: TenderLaneDraft[] = [];
  rows.forEach((row, i) => {
    if (i <= mapping.headerRow) return;
    const origin = cell(row, mapping.columns.origin);
    const destination = cell(row, mapping.columns.destination);
    if (!origin || !destination) return;
    const volumeText = cell(row, mapping.columns.volume).replace(/,/g, '');
    const volume = volumeText && Number.isFinite(Number(volumeText)) ? Number(volumeText) : null;
    out.push({
      row: rowNumbers[i] ?? i + 1,
      originText: origin,
      destinationText: destination,
      originCountry: cell(row, mapping.columns.originCountry) || null,
      destinationCountry: cell(row, mapping.columns.destinationCountry) || null,
      mode: modeFrom(cell(row, mapping.columns.mode), mapping.defaultMode),
      equipment: cell(row, mapping.columns.equipment) || null,
      volume,
      volumeUnit: cell(row, mapping.columns.volumeUnit) || null,
      currency: cell(row, mapping.columns.currency).toUpperCase() || null,
      prices: mapping.prices,
      remarks: cell(row, mapping.columns.remarks) || null,
    });
  });
  return out;
}

/** Duplicate lanes are priced once and filled in every row (02 §3.12 edge case). */
export function laneKey(
  l: Pick<TenderLaneDraft, 'originText' | 'destinationText' | 'mode' | 'equipment'>,
): string {
  const n = (s: string | null) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return [
    n(l.originText),
    n(l.destinationText),
    l.mode ?? '',
    equipmentKey(l.equipment) ?? n(l.equipment),
  ].join('|');
}

/** Locations by the known places first; what is left goes to `tender.normalize_locations` in batches. */
export function resolveLane(l: TenderLaneDraft): {
  originCode: string | null;
  destinationCode: string | null;
} {
  if (!l.mode) return { originCode: null, destinationCode: null };
  return {
    originCode: resolveLocation(l.originText, l.mode),
    destinationCode: resolveLocation(l.destinationText, l.mode),
  };
}

export interface TenderStrategy {
  /** The tender's markup (margin ÷ cost, D2); null uses the customer's rule. */
  markupPercent: number | null;
  /** Lanes at or above this annual volume get the markup lowered by `reducePoints`, never below the floor. */
  volumeDiscount: { minVolume: number; reducePoints: number } | null;
}

/** The markup for one lane (02 §3.12 step 4). */
export function laneMarkup(
  strategy: TenderStrategy,
  ruleMarkup: number,
  floorPercent: number,
  volume: number | null,
): number {
  const base = strategy.markupPercent ?? ruleMarkup;
  const discounted =
    strategy.volumeDiscount && volume !== null && volume >= strategy.volumeDiscount.minVolume
      ? base - strategy.volumeDiscount.reducePoints
      : base;
  return Math.max(floorPercent, discounted);
}

export interface PricedLane {
  source: 'rate_sheet' | 'rate_request' | 'manual' | 'gap';
  sellMinor: number | null;
  costMinor: number | null;
  currency: string | null;
  volume: number | null;
}

/** The output's summary sheet (02 §3.12 step 6). */
export function tenderSummary(lanes: PricedLane[]) {
  const priced = lanes.filter((l) => l.source !== 'gap' && l.sellMinor !== null && l.costMinor !== null);
  const markups = priced
    .filter((l) => l.costMinor! > 0)
    .map((l) => ((l.sellMinor! - l.costMinor!) / l.costMinor!) * 100);
  const withVolume = priced.filter((l) => l.volume !== null);
  return {
    lanes: lanes.length,
    priced: priced.length,
    gaps: lanes.length - priced.length,
    averageMarkupPercent: markups.length
      ? Math.round((markups.reduce((a, b) => a + b, 0) / markups.length) * 10) / 10
      : null,
    /** Sell × annual volume, per currency, when volumes were given. */
    annualValue: [...new Set(withVolume.map((l) => l.currency ?? ''))].map((currency) => ({
      currency,
      amountMinor: withVolume
        .filter((l) => (l.currency ?? '') === currency)
        .reduce((n, l) => n + l.sellMinor! * l.volume!, 0),
    })),
  };
}

// ---------------------------------------------------------------------------------------------------
// Mapping from the AI's suggestion (02 §3.12 step 2): a person confirms it before anything is priced.

/** The AI's mapping as `tender.map_columns` returns it (fields in snake case, one entry per column). */
export interface SuggestedMapping {
  sheet: string;
  headerRow: number;
  columns: Array<{ index: number; field: string; band: string | null; confidence: number }>;
}

const FIELD_OF: Record<string, TenderField> = {
  origin: 'origin',
  destination: 'destination',
  origin_country: 'originCountry',
  destination_country: 'destinationCountry',
  mode: 'mode',
  equipment: 'equipment',
  volume: 'volume',
  volume_unit: 'volumeUnit',
  currency: 'currency',
  transit_to_fill: 'transitTime',
  remarks: 'remarks',
};

/**
 * The suggestion as a mapping a person can edit; without a mode column the mode is guessed from the
 * headers, and container sizes in the equipment column mean sea FCL.
 */
export function mappingFromSuggestion(
  s: SuggestedMapping,
  headers: string[],
  rows: string[][] = [],
): TenderMapping {
  const columns: Partial<Record<TenderField, number>> = {};
  for (const c of [...s.columns].sort((a, b) => b.confidence - a.confidence)) {
    const field = FIELD_OF[c.field];
    if (field && columns[field] === undefined) columns[field] = c.index;
  }
  const prices = s.columns
    .filter((c) => c.field === 'price_to_fill')
    .sort((a, b) => a.index - b.index)
    .map((c) => ({ column: c.index, band: c.band }));
  return {
    sheet: s.sheet,
    headerRow: s.headerRow,
    columns,
    prices,
    defaultMode:
      columns.mode !== undefined
        ? null
        : columns.equipment !== undefined &&
            rows
              .slice(s.headerRow + 1, s.headerRow + 21)
              .some((r) => equipmentKey(r[columns.equipment!] ?? null))
          ? 'sea_fcl'
          : modeFromHeaders(headers, prices),
  };
}

/** A sheet without a mode column: weight bands mean air, containers sea, trucks road (02 §3.12 step 2). */
export function modeFromHeaders(headers: string[], prices: PriceColumn[]): Mode | null {
  const text = headers.join(' ').toLowerCase();
  if (prices.some((p) => p.band !== null && /kg|\+\s*\d/.test(p.band.toLowerCase()))) return 'air';
  if (/\b(airport|awb|chargeable|kg)\b/.test(text)) return 'air';
  if (/\b(w\/m|cbm|lcl)\b/.test(text)) return 'sea_lcl';
  if (/\b(truck|trip|trailer|flatbed)\b/.test(text)) return 'road';
  if (/\b(containers?|teu|40hc|pol|pod|ports?|fcl|sea|ocean|vessel)\b/.test(text)) return 'sea_fcl';
  return modeFrom(text, null);
}

/** What a confirmed mapping must have before pricing (the review step's checks). */
export function mappingProblems(m: TenderMapping): string[] {
  const out: string[] = [];
  if (m.columns.origin === undefined) out.push('Choose the origin column');
  if (m.columns.destination === undefined) out.push('Choose the destination column');
  if (m.prices.length === 0) out.push('Choose at least one column to write prices into');
  if (m.columns.mode === undefined && m.defaultMode === null) out.push('Choose the mode of this sheet');
  const used = [...Object.values(m.columns), ...m.prices.map((p) => p.column)];
  if (new Set(used).size !== used.length) out.push('A column is used for two fields');
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Pricing a lane (02 §3.12 step 4): the rates and currency rules of quotes, one unit at a time (a
// container, a kg at a weight band, a W/M, a truck), freight and its surcharges, no local charges.

export interface LaneBandPrice {
  column: number;
  band: string | null;
  costMinor: number;
  sellMinor: number;
}

export type LanePrice =
  | {
      kind: 'priced';
      rateId: string;
      carrier: string | null;
      transitDays: number | null;
      validTo: string;
      markupPercent: number;
      prices: LaneBandPrice[];
      /** What the per-shipment surcharges were left out of a per-unit price ("+ AED 350 per shipment"). */
      excluded: string[];
    }
  | { kind: 'gap'; reason: GapReason; note: string | null };

export interface LanePriceInput {
  mode: Mode | null;
  originCode: string | null;
  destinationCode: string | null;
  equipment: string | null;
  bands: PriceColumn[];
  rates: RateRow[];
  groups?: LocationGroups;
  /** YYYY-MM-DD: rates valid on this day. */
  today: string;
  currency: string;
  fx: FxTable;
  markupPercent: number;
  /** Major units a container or truck price is rounded to (D1); per-kg and per-W/M prices keep cents. */
  roundSellTo: number;
}

const CONTAINER_UNIT: Record<string, RateUnit> = { '20': 'per_20', '40': 'per_40', '40hc': 'per_40hc' };
const CONTAINER_UNITS = new Set<RateUnit>(['per_20', 'per_40', 'per_40hc']);

/** "+45 kg" → 45, "-45" → 0 (the normal rate), "100-300 kg" → 100, "Min" → null. */
export function bandQty(band: string | null): number | null {
  if (!band) return 0;
  const t = band.toLowerCase().replace(/\s/g, '');
  if (/^min/.test(t)) return null;
  if (/^[-<]/.test(t)) return 0;
  const n = t.match(/(\d+(?:\.\d+)?)/);
  return n ? Number(n[1]) : 0;
}

/** The unit a band of this lane is priced in, or null when we do not price it. */
function unitFor(
  mode: Mode,
  equipment: string | null,
  band: string | null,
): RateUnit | 'per_wm_or_cbm' | null {
  if (mode === 'sea_fcl') {
    const key = equipmentKey(band) ?? equipmentKey(equipment);
    return key ? (CONTAINER_UNIT[key] ?? null) : null;
  }
  if (mode === 'air') return 'per_kg';
  if (mode === 'sea_lcl') return 'per_wm_or_cbm';
  return 'per_shipment';
}

/** The truck a road rate prices ("40ft flatbed") matches the tender's words ("Flatbed 40ft"). */
function truckMatches(service: string, equipment: string | null): boolean {
  if (!equipment) return true;
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]+|\d+/g) ?? []);
  const want = words(equipment);
  const have = words(service);
  const key = ['flatbed', 'curtain', 'pickup', 'reefer', 'lowbed', 'tipper'].find((k) =>
    [...want].some((w) => w.startsWith(k)),
  );
  return key ? [...have].some((w) => w.startsWith(key)) : true;
}

/** One unit's cost at a band, in the rate's currency; null when the rate has no price for it. */
function unitCost(rate: RateRow, qty: number | null): { costMinor: number; excluded: string[] } | null {
  const bands = [...rate.breaks].sort((a, b) => a.minQty - b.minQty);
  if (bands.length === 0) return null;
  const excluded: string[] = [];
  if (qty === null) {
    // "Min": the minimum charge, as it is.
    return rate.minChargeMinor === null ? null : { costMinor: rate.minChargeMinor, excluded };
  }
  const price = ([...bands].reverse().find((b) => b.minQty <= qty) ?? bands[0]!).priceMinor;
  let cost = price;
  for (const s of rate.surcharges) {
    if (s.basis === 'percent_of_freight') {
      cost += (price * (s.percent ?? 0)) / 100;
      continue;
    }
    // A unit price is one price: a surcharge in another currency, or charged per shipment on a per-unit
    // rate, is left out and named in the notes.
    const applies =
      s.currency === rate.currency &&
      (s.basis === 'per_container'
        ? CONTAINER_UNITS.has(rate.unit)
        : s.basis === 'per_shipment'
          ? rate.unit === 'per_shipment'
          : s.basis === 'per_kg'
            ? rate.unit === 'per_kg'
            : rate.unit === 'per_wm' || rate.unit === 'per_cbm');
    if (applies) cost += s.amountMinor;
    else excluded.push(s.name);
  }
  return { costMinor: cost, excluded };
}

/**
 * The price of one lane in every price column, from the cheapest valid rate, or the gap and its reason
 * (02 §3.12 steps 4–5). Re-pricing the same lane against the same rates gives the same result.
 */
export function priceTenderLane(input: LanePriceInput): LanePrice {
  const { mode } = input;
  if (!mode) return { kind: 'gap', reason: 'mode_unknown', note: null };
  if (!input.originCode || !input.destinationCode)
    return { kind: 'gap', reason: 'location_unclear', note: null };
  const bands = input.bands.length ? input.bands : [{ column: -1, band: null }];
  const units = bands.map((b) => unitFor(mode, input.equipment, b.band));
  if (units.some((u) => u === null))
    return { kind: 'gap', reason: 'unsupported_equipment', note: input.equipment };
  const lane = (unit: RateUnit | 'per_wm_or_cbm') => {
    const all = laneRates(
      input.rates,
      {
        mode,
        originCode: input.originCode!,
        destinationCode: input.destinationCode!,
        readyDate: input.today,
      },
      input.groups ?? {},
    );
    const fits = (r: RateRow) =>
      unit === 'per_wm_or_cbm'
        ? r.unit === 'per_wm' || r.unit === 'per_cbm'
        : r.unit === unit && (mode !== 'road' || truckMatches(r.service, input.equipment));
    return { valid: all.valid.filter(fits), expired: all.expired.filter(fits) };
  };
  const round = (exact: number, unit: RateUnit | 'per_wm_or_cbm' | null) => {
    if (unit === 'per_kg' || unit === 'per_wm_or_cbm') return Math.floor(exact + 0.5 + 1e-9);
    const step = input.roundSellTo * 100;
    return Math.floor(exact / step + 0.5 + 1e-9) * step;
  };
  // The rates that price every band of the lane, each priced; the cheapest wins.
  const first = lane(units[0]!);
  if (first.valid.length === 0)
    return first.expired.length
      ? {
          kind: 'gap',
          reason: 'expired_rate',
          note: `Rate expired ${[...first.expired].sort((a, b) => b.validTo.localeCompare(a.validTo))[0]!.validTo}`,
        }
      : { kind: 'gap', reason: 'no_rate', note: null };
  const candidates = first.valid.flatMap((rate) => {
    const prices: LaneBandPrice[] = [];
    const excluded = new Set<string>();
    for (const [i, b] of bands.entries()) {
      const unit = units[i]!;
      // Another band of a container lane may need another unit (a 20′ and a 40′ column): its own rate.
      const bandRate =
        unit === units[0]
          ? rate
          : (lane(unit).valid.find((r) => r.carrierName === rate.carrierName) ?? lane(unit).valid[0]);
      if (!bandRate) return [];
      const cost = unitCost(bandRate, mode === 'air' ? bandQty(b.band) : 0);
      if (!cost) return [];
      const converted = convertMinor(Math.round(cost.costMinor), bandRate.currency, input.currency, input.fx);
      if (converted === null) return [];
      cost.excluded.forEach((e) => excluded.add(e));
      const exactSell = (cost.costMinor * (100 + input.markupPercent)) / 100;
      const sellConverted = convertMinor(Math.round(exactSell), bandRate.currency, input.currency, input.fx)!;
      prices.push({
        column: b.column,
        band: b.band,
        costMinor: converted,
        sellMinor: round(sellConverted, unit),
      });
    }
    return [{ rate, prices, excluded: [...excluded] }];
  });
  if (candidates.length === 0)
    return { kind: 'gap', reason: 'no_rate', note: 'No exchange rate or price for this unit' };
  const best = candidates.sort(
    (a, b) => a.prices[0]!.sellMinor - b.prices[0]!.sellMinor || a.rate.id.localeCompare(b.rate.id),
  )[0]!;
  return {
    kind: 'priced',
    rateId: best.rate.id,
    carrier: best.rate.carrierName,
    transitDays: best.rate.transitDays,
    validTo: best.rate.validTo,
    markupPercent: input.markupPercent,
    prices: best.prices,
    excluded: best.excluded,
  };
}

/** The markup the margin rules give a tender lane before the tender's own strategy (D2: markup basis). */
export function ruleMarkupFor(
  rules: MarginRule[],
  q: { mode: Mode; customerId: string | null; originCode: string; destinationCode: string },
  defaultMarkupPercent: number,
): number {
  const rule = marginRuleFor(rules, q);
  return rule && rule.markupType === 'percent' ? rule.markupValue : defaultMarkupPercent;
}
