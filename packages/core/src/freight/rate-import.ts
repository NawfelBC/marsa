import type { Mode } from '../enums';
import { resolveLocation } from '../locations';
import type { RateBreak, RateUnit, Surcharge } from './rates';

// Rate sheet import (02 §2.11.2 steps 2, 4 and 5): which column holds what, a signature that recognises a
// carrier's format next time, and every row parsed into rates or into a row error. One row per lane
// ("Format A": weight-break columns MIN, -45, +45 … or container columns 20′ / 40′ / 40′ HC). Code only.

export type RateField =
  | 'origin'
  | 'destination'
  | 'via'
  | 'carrier'
  | 'service'
  | 'transitDays'
  | 'currency'
  | 'min'
  | 'validFrom'
  | 'validTo'
  | 'fsc'
  | 'ssc'
  | 'per_20'
  | 'per_40'
  | 'per_40hc'
  | 'per_shipment'
  | 'per_wm'
  | `break:${number}`;

export type ColumnMapping = Record<number, RateField | null>;

const norm = (h: string) =>
  h
    .toLowerCase()
    .replace(/[′'’"]/g, '')
    .replace(/[^a-z0-9+\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const RULES: Array<[RegExp, RateField]> = [
  [/^(origin|from|pol|port of loading|origin airport|airport of departure|aod)$/, 'origin'],
  [/^(destination|dest|to|pod|port of discharge|destination airport)$/, 'destination'],
  [/^(via|routing|transit point|transshipment)$/, 'via'],
  [/^(carrier|airline|line|shipping line|trucker)$/, 'carrier'],
  [/^(service|truck|truck type|equipment)$/, 'service'],
  [/^(transit|transit days|tt|transit time|days)$/, 'transitDays'],
  [/^(currency|curr|ccy)$/, 'currency'],
  [/^(min|minimum|m|min charge|minimum charge)$/, 'min'],
  [/^(valid from|from date|effective|effective from)$/, 'validFrom'],
  [/^(valid to|valid until|validity|expiry|until)$/, 'validTo'],
  [/^(fsc|fuel|fuel surcharge|myc)$/, 'fsc'],
  [/^(ssc|security|security surcharge|xray)$/, 'ssc'],
  [/^(20|20gp|20ft|20 dv|20dv)$/, 'per_20'],
  [/^(40|40gp|40ft|40 dv|40dv)$/, 'per_40'],
  [/^(40hc|40 hc|40hq|40 high cube)$/, 'per_40hc'],
  [/^(per truck|truck rate|rate per truck|price)$/, 'per_shipment'],
  [/^(per wm|w m|wm|rate per wm)$/, 'per_wm'],
  [/^(n|normal|-45|45|under 45)$/, 'break:0'],
];

/** A first guess for each column from its header (the person confirms it in the grid). */
export function proposeMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<RateField>();
  headers.forEach((raw, i) => {
    const h = norm(raw);
    let field: RateField | null = RULES.find(([re]) => re.test(h))?.[1] ?? null;
    const brk = /^\+?\s*(\d{2,4})\s*(kg)?$/.exec(h);
    if (!field && brk && h.startsWith('+')) field = `break:${Number(brk[1])}`;
    if (field && used.has(field)) field = null;
    if (field) used.add(field);
    mapping[i] = field;
  });
  return mapping;
}

/** The headers' fingerprint: the same carrier format matches its saved template (02 §2.11.2 step 2). */
export function headerSignature(headers: string[]): string {
  return headers.map(norm).filter(Boolean).join('|');
}

export interface ParsedRate {
  originCode: string;
  destinationCode: string;
  viaCode: string | null;
  carrierName: string | null;
  service: string;
  routing: string | null;
  transitDays: number | null;
  unit: RateUnit;
  breaks: RateBreak[];
  minChargeMinor: number | null;
  currency: string;
  surcharges: Surcharge[];
  validFrom: string;
  validTo: string;
}

export interface ImportResult {
  rates: ParsedRate[];
  errors: Array<{ row: number; message: string }>;
  lanes: number;
}

const amount = (cell: string | undefined): number | null => {
  if (cell === undefined) return null;
  // A currency code in front of the number ("USD 42") is dropped; words such as "TBA" stay and fail.
  const t = cell.replace(/[,\s]/g, '').replace(/^[A-Z]{3}(?=[\d.-])/i, '');
  if (t === '' || t === '-') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
};
const DATE = /^(\d{4})-(\d{2})-(\d{2})$|^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/;
const isoDate = (cell: string | undefined): string | null => {
  const m = DATE.exec((cell ?? '').trim());
  if (!m) return null;
  if (m[1]) return `${m[1]}-${m[2]}-${m[3]}`;
  return `${m[6]}-${m[5]!.padStart(2, '0')}-${m[4]!.padStart(2, '0')}`;
};

/**
 * Every data row through the mapping (02 §2.11.2 step 5): places to UN/LOCODE for the sheet's mode,
 * prices to minor units, breaks ascending and not negative. A row that fails is reported with its number
 * (1-based, as the spreadsheet shows it) and the rest still import.
 */
export function parseRateRows(
  rows: string[][],
  mapping: ColumnMapping,
  sheet: { mode: Mode; currency: string; validFrom: string; validTo: string; headerRow: number },
): ImportResult {
  const col = (field: RateField) => Object.entries(mapping).find(([, f]) => f === field)?.[0];
  const cell = (row: string[], field: RateField) => {
    const c = col(field);
    return c === undefined ? undefined : row[Number(c)]?.trim();
  };
  const breakCols = Object.entries(mapping)
    .filter(([, f]) => f?.startsWith('break:'))
    .map(([c, f]) => ({ c: Number(c), minQty: Number(f!.slice(6)) }))
    .sort((a, b) => a.minQty - b.minQty);
  const unitCols = (['per_20', 'per_40', 'per_40hc', 'per_shipment', 'per_wm'] as const).filter(
    (u) => col(u) !== undefined,
  );
  const rates: ParsedRate[] = [];
  const errors: ImportResult['errors'] = [];
  const lanes = new Set<string>();
  rows.forEach((row, i) => {
    const line = sheet.headerRow + 1 + i + 1;
    if (row.every((c) => (c ?? '').trim() === '')) return;
    const originText = cell(row, 'origin');
    const destText = cell(row, 'destination');
    const originCode = originText ? resolveLocation(originText, sheet.mode) : null;
    const destinationCode = destText ? resolveLocation(destText, sheet.mode) : null;
    if (!originCode || !destinationCode) {
      errors.push({
        row: line,
        message: `Unknown place: ${(!originCode ? originText : destText) || '(empty)'}`,
      });
      return;
    }
    const currency = (cell(row, 'currency') || sheet.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      errors.push({ row: line, message: `Unknown currency: ${currency}` });
      return;
    }
    const minor = (v: number) => Math.round(v * 100);
    const validFrom = isoDate(cell(row, 'validFrom')) ?? sheet.validFrom;
    const validTo = isoDate(cell(row, 'validTo')) ?? sheet.validTo;
    if (validTo < validFrom) {
      errors.push({ row: line, message: 'Valid to is before valid from' });
      return;
    }
    const viaText = cell(row, 'via');
    const via = viaText && !/^(direct|-)$/i.test(viaText) ? viaText : null;
    const base = {
      originCode,
      destinationCode,
      viaCode: via ? (resolveLocation(via, sheet.mode) ?? null) : null,
      carrierName: cell(row, 'carrier') || null,
      routing: via ? `via ${via}` : 'direct',
      transitDays: (() => {
        const t = amount(cell(row, 'transitDays'));
        return t === null || Number.isNaN(t) ? null : Math.round(t);
      })(),
      currency,
      validFrom,
      validTo,
    };
    const surcharges: Surcharge[] = [];
    for (const [field, code, name] of [
      ['fsc', 'FSC', 'Fuel surcharge'],
      ['ssc', 'SSC', 'Security surcharge'],
    ] as const) {
      const v = amount(cell(row, field));
      if (v !== null && !Number.isNaN(v) && v > 0)
        surcharges.push({ code, name, basis: 'per_kg', amountMinor: minor(v), currency });
    }
    const made: ParsedRate[] = [];
    if (breakCols.length) {
      const breaks: RateBreak[] = [];
      let bad: string | null = null;
      for (const b of breakCols) {
        const v = amount(row[b.c]);
        if (v === null) continue;
        if (Number.isNaN(v) || v < 0) bad = `Price not a positive number at +${b.minQty}`;
        else breaks.push({ minQty: b.minQty, priceMinor: minor(v) });
      }
      if (!bad && breaks.some((b, k) => k > 0 && b.priceMinor > breaks[k - 1]!.priceMinor)) {
        bad = 'Weight-break prices must not rise with the weight';
      }
      if (bad) {
        errors.push({ row: line, message: bad });
        return;
      }
      const min = amount(cell(row, 'min'));
      if (breaks.length > 0)
        made.push({
          ...base,
          service: via ? 'transshipment' : 'direct',
          unit: sheet.mode === 'sea_lcl' ? 'per_wm' : 'per_kg',
          breaks,
          minChargeMinor: min !== null && !Number.isNaN(min) ? minor(min) : null,
          surcharges,
        });
    }
    for (const u of unitCols) {
      const v = amount(cell(row, u));
      if (v === null) continue;
      if (Number.isNaN(v) || v < 0) {
        errors.push({ row: line, message: `Price not a positive number (${u.replace('per_', '')})` });
        return;
      }
      made.push({
        ...base,
        service: cell(row, 'service') || (via ? 'transshipment' : 'direct'),
        unit: u,
        breaks: [{ minQty: 0, priceMinor: minor(v) }],
        minChargeMinor: null,
        surcharges,
      });
    }
    if (made.length === 0) {
      errors.push({ row: line, message: 'No price on this row' });
      return;
    }
    lanes.add(`${originCode}>${destinationCode}`);
    rates.push(...made);
  });
  return { rates, errors, lanes: lanes.size };
}
