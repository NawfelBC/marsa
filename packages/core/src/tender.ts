import type { Mode } from './enums';
import { resolveLocation } from './locations';

// The Tender Analyst's rules (02 §3.12), all code: lanes read from the customer's sheet through the
// mapping a person confirmed, their locations and equipment normalised, duplicates priced once, the
// tender's margin strategy, gaps with reasons, and the summary of the output.

export const TENDER_FIELDS = [
  'origin',
  'destination',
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

export interface TenderLaneDraft {
  /** The sheet row (1-based, as the customer sees it). */
  row: number;
  originText: string;
  destinationText: string;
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
