import type { Mode } from '../enums';
import { currencyExponent } from '../format';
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
  // BAF/bunker is sea freight's fuel surcharge, charged per container on FCL sheets.
  [/^(fsc|fuel|fuel surcharge|myc|baf|bunker|bunker surcharge|bunker adjustment factor)$/, 'fsc'],
  [/^(ssc|security|security surcharge|xray)$/, 'ssc'],
  [/^(20|20gp|20ft|20 dv|20dv)$/, 'per_20'],
  [/^(40|40gp|40ft|40 dv|40dv)$/, 'per_40'],
  [/^(40hc|40 hc|40hq|40 high cube)$/, 'per_40hc'],
  [/^(per truck|truck rate|rate per truck|price)$/, 'per_shipment'],
  [/^(per wm|w m|wm|rate per wm|rate per w m|per w m)$/, 'per_wm'],
  [/^(n|normal|-45|under 45)$/, 'break:0'],
];

const stripUnitNote = (header: string) =>
  header.replace(/\([^)]*\)/g, ' ').replace(/\s*\/\s*[a-z]+\s*$/i, '');

/** A first guess for each column from its header (the person confirms it in the grid). */
export function proposeMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<RateField>();
  headers.forEach((raw, i) => {
    const h = norm(raw);
    const find = (text: string) => RULES.find(([re]) => re.test(text))?.[1] ?? null;
    // "Min charge (AED)", "Fuel surcharge /kg": the unit note is not part of the field's name.
    let field: RateField | null = find(h) ?? find(norm(stripUnitNote(raw)));
    const brk = /^\+?\s*(\d{2,4})\s*(kg)?$/.exec(h);
    // "+45", or a plain "45 | 100 | 300" (tariff notation: from that weight up). 20 and 40 are containers.
    if (!field && brk && (h.startsWith('+') || Number(brk[1]) >= 45)) field = `break:${Number(brk[1])}`;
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

/**
 * Whether a saved template's column positions still hold: the signature leaves blank headers out, so a
 * spacer column added before a mapped one would move every price one column over (a 40′ priced at the
 * 20′ rate). Then the mapping is proposed again for the person to confirm.
 */
export function templateFits(headers: string[], mapping: ColumnMapping): boolean {
  const mapped = Object.entries(mapping)
    .filter(([, f]) => f !== null && f !== undefined)
    .map(([c]) => Number(c));
  const last = Math.max(-1, ...mapped);
  return headers.slice(0, last + 1).every((h) => norm(h) !== '');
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

const cleanCell = (cell: string) => cell.replace(/\s/g, '').replace(/^[A-Z]{3}(?=[\d.,-])/i, '');

/**
 * "1.450" in a file that writes decimals with a dot: 1.45, or 1,450 written the European way? Only a
 * currency with three decimals (KWD, BHD, OMR) makes it plainly 1.450 (B157).
 */
const ambiguousDot = (cell: string | undefined, decimalComma: boolean, threeDecimals: boolean) =>
  cell !== undefined && !decimalComma && !threeDecimals && /^-?[1-9]\d{0,2}\.\d{3}$/.test(cleanCell(cell));

/**
 * A price cell as a number: a currency code in front ("USD 42") is dropped, thousands commas are fine
 * ("1,450.00"), a decimal comma only in a semicolon file ("9,20"); "9,20" in a comma file is ambiguous
 * and fails the row instead of becoming 920, as does "1.450" outside a three-decimal currency (B157).
 * Words ("TBA") fail too.
 */
const amount = (cell: string | undefined, decimalComma = false, threeDecimals = false): number | null => {
  if (cell === undefined) return null;
  let t = cleanCell(cell);
  // "n/a", "-" and the like mean no price in this column.
  if (t === '' || /^(-|–|—|n\/?a|nil|none)$/i.test(t)) return null;
  if (ambiguousDot(cell, decimalComma, threeDecimals)) return Number.NaN;
  if (decimalComma) t = t.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  else if (/^-?\d+,\d{1,2}$/.test(t)) return Number.NaN;
  else t = t.replace(/,(?=\d{3}\b)/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
};
const DATE = /^(\d{4})-(\d{2})-(\d{2})$|^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/;
/**
 * A validity date: ISO, or day/month/year as the Gulf writes it, month/day/year when the second number
 * cannot be a month ("12/31/2026"). A date that does not exist is `false` (the row fails); empty is null.
 */
const isoDate = (cell: string | undefined, monthFirst = false): string | null | false => {
  const text = (cell ?? '').trim();
  if (text === '') return null;
  const m = DATE.exec(text);
  if (!m) return false;
  const [y, mo, d] = m[1]
    ? [Number(m[1]), Number(m[2]), Number(m[3])]
    : Number(m[5]) > 12 || (monthFirst && Number(m[4]) <= 12)
      ? [Number(m[6]), Number(m[4]), Number(m[5])]
      : [Number(m[6]), Number(m[5]), Number(m[4])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return false;
  return date.toISOString().slice(0, 10);
};

const UNITS_BY_MODE: Record<Mode, readonly string[]> = {
  air: [],
  road: ['per_shipment'],
  sea_lcl: ['per_wm'],
  sea_fcl: ['per_20', 'per_40', 'per_40hc'],
};
const UNIT_COLUMN_TEXT: Record<string, string> = {
  per_20: "20'",
  per_40: "40'",
  per_40hc: "40' HC",
  per_shipment: 'per truck',
  per_wm: 'per W/M',
};
const MODE_FOR_UNIT: Record<string, string> = {
  per_20: 'Sea FCL',
  per_40: 'Sea FCL',
  per_40hc: 'Sea FCL',
  per_shipment: 'Road',
  per_wm: 'Sea LCL',
};
const MODE_ARTICLE: Record<Mode, string> = {
  air: 'an Air',
  road: 'a Road',
  sea_lcl: 'a Sea LCL',
  sea_fcl: 'a Sea FCL',
};

/** Fields whose cells are amounts of money. */
const PRICE_FIELD = /^(break:\d+|per_20|per_40|per_40hc|per_shipment|per_wm|min|fsc|ssc)$/;

/** An ISO 4217 code the runtime knows (so "TBA" and "XXX" are not currencies). */
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

/**
 * Currencies a freight sheet's headers name ("20GP (USD)", "Rate in EUR"). Only the ones forwarders quote
 * in: "All in" or "Min" are three letters too, and "ALL" is a currency code.
 */
const HEADER_CURRENCIES = [
  'USD',
  'EUR',
  'AED',
  'SAR',
  'KWD',
  'BHD',
  'OMR',
  'QAR',
  'GBP',
  'CNY',
  'INR',
  'JPY',
];
const headerCurrencies = (header: string) =>
  HEADER_CURRENCIES.filter((c) => new RegExp(`(^|[^A-Za-z])${c}([^A-Za-z]|$)`, 'i').test(header));

/** "EUR 1,200" → "EUR": the code written in front of a price. */
const prefixCurrency = (cell: string | undefined) =>
  /^\s*([A-Za-z]{3})\s?(?=[\d.,-])/.exec(cell ?? '')?.[1]?.toUpperCase();

/**
 * Every data row through the mapping (02 §2.11.2 step 5): places to UN/LOCODE for the sheet's mode,
 * prices to minor units, breaks ascending and not negative. A row that fails is reported with its number
 * (1-based, as the spreadsheet shows it) and the rest still import.
 */
export function parseRateRows(
  rows: string[][],
  mapping: ColumnMapping,
  sheet: {
    mode: Mode;
    currency: string;
    validFrom: string;
    validTo: string;
    headerRow: number;
    /** Each data row's number in the file (blank rows skipped by the reader still count). */
    rowNumbers?: number[];
    /** A semicolon CSV writes decimals with a comma. */
    decimalComma?: boolean;
    /** The header row: a currency named on the price columns must be the sheet's. */
    headers?: string[];
  },
): ImportResult {
  const decimalComma = sheet.decimalComma ?? false;
  const col = (field: RateField) => Object.entries(mapping).find(([, f]) => f === field)?.[0];
  // A USD sheet imported with the AED the form starts on would cost every quote 3.67 times too little.
  if (sheet.headers && col('currency') === undefined) {
    const named = new Set(
      Object.entries(mapping)
        .filter(([, f]) => f !== null && f !== undefined && PRICE_FIELD.test(f))
        .flatMap(([c]) => headerCurrencies(sheet.headers![Number(c)] ?? '')),
    );
    const other = [...named].find((c) => c !== sheet.currency.toUpperCase());
    if (named.size === 1 && other)
      return {
        rates: [],
        errors: [
          {
            // The header's own line, as the spreadsheet numbers it (the data starts on the line after).
            row: sheet.headerRow + 1,
            message: `The price columns say ${other}, but the sheet's currency is ${sheet.currency.toUpperCase()}. Choose ${other} and import again`,
          },
        ],
        lanes: 0,
      };
  }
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
  // One order per date column: a column that writes "11/30/2026" anywhere writes month/day on every row,
  // so its "11/12/2026" is 12 November, not 11 December. Unless a cell says so, day/month (the Gulf's).
  const monthFirst = (field: RateField) => {
    const c = col(field);
    if (c === undefined) return false;
    const parts = rows.map((r) => /^(\d{1,2})[/.](\d{1,2})[/.]\d{4}$/.exec(r[Number(c)]?.trim() ?? ''));
    const md = parts.some((p) => p && Number(p[2]) > 12);
    const dm = parts.some((p) => p && Number(p[1]) > 12);
    return md && !dm;
  };
  const fromMonthFirst = monthFirst('validFrom');
  const toMonthFirst = monthFirst('validTo');
  // A column's unit must be one the mode prices with: an FCL sheet left on the form's Air would make air
  // rates per container, and an air quote would then charge each kilogram a container's price.
  const misfit = unitCols.find((u) => !UNITS_BY_MODE[sheet.mode].includes(u));
  if (misfit)
    return {
      rates: [],
      errors: [
        {
          row: sheet.headerRow + 1,
          message: `A ${UNIT_COLUMN_TEXT[misfit]} column is not ${MODE_ARTICLE[sheet.mode]} price: choose the sheet's mode (${MODE_FOR_UNIT[misfit]}?) and import again`,
        },
      ],
      lanes: 0,
    };
  const rates: ParsedRate[] = [];
  const errors: ImportResult['errors'] = [];
  const lanes = new Set<string>();
  rows.forEach((row, i) => {
    const line = sheet.rowNumbers?.[i] ?? sheet.headerRow + 1 + i + 1;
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
    // A code written on the prices ("USD 42") is the row's currency when no column says otherwise; one
    // that contradicts the currency column fails the row instead of being dropped.
    const written = [
      ...new Set(
        row
          .filter((_, k) => {
            const f = mapping[k];
            return f !== null && f !== undefined && PRICE_FIELD.test(f);
          })
          .map(prefixCurrency)
          .filter((c): c is string => c !== undefined && CURRENCIES.has(c)),
      ),
    ];
    if (written.length > 1) {
      errors.push({
        row: line,
        message: `Prices on this row are in ${written.join(' and ')}: one currency per row`,
      });
      return;
    }
    const column = cell(row, 'currency')?.toUpperCase() || null;
    if (column && written[0] && written[0] !== column) {
      const price = row.find((c) => prefixCurrency(c) === written[0])!.trim();
      errors.push({ row: line, message: `Price ${price} is not in the row currency (${column})` });
      return;
    }
    const currency = (column ?? written[0] ?? sheet.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency) || !CURRENCIES.has(currency)) {
      errors.push({ row: line, message: `Unknown currency: ${currency}` });
      return;
    }
    const minor = (v: number) => Math.round(v * 10 ** currencyExponent(currency));
    const threeDecimals = currencyExponent(currency) === 3;
    const money = (c: string | undefined) => amount(c, decimalComma, threeDecimals);
    // "1.450": ask instead of guessing 1.45 or 1,450 (B157).
    const unclear = (c: string | undefined) =>
      ambiguousDot(c, decimalComma, threeDecimals)
        ? `Price ${c!.trim()} is unclear: 1,450 or 1.45? Write it as 1450 or 1.45`
        : null;
    const from = isoDate(cell(row, 'validFrom'), fromMonthFirst);
    const to = isoDate(cell(row, 'validTo'), toMonthFirst);
    if (from === false || to === false) {
      errors.push({
        row: line,
        message: `Date not understood: ${from === false ? cell(row, 'validFrom') : cell(row, 'validTo')}`,
      });
      return;
    }
    const validFrom = from ?? sheet.validFrom;
    const validTo = to ?? sheet.validTo;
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
        const t = money(cell(row, 'transitDays'));
        return t === null || Number.isNaN(t) ? null : Math.round(t);
      })(),
      currency,
      validFrom,
      validTo,
    };
    // Surcharges follow the sheet's unit: per kg for air and road, per W/M for LCL, per container for FCL.
    const surchargeBasis =
      sheet.mode === 'sea_lcl' ? 'per_wm' : sheet.mode === 'sea_fcl' ? 'per_container' : 'per_kg';
    const surcharges: Surcharge[] = [];
    for (const [field, code, name] of [
      ['fsc', 'FSC', 'Fuel surcharge'],
      ['ssc', 'SSC', 'Security surcharge'],
    ] as const) {
      const v = money(cell(row, field));
      if (v !== null && Number.isNaN(v)) {
        errors.push({ row: line, message: `${name} is not a number` });
        return;
      }
      if (v !== null && v > 0)
        surcharges.push({ code, name, basis: surchargeBasis, amountMinor: minor(v), currency });
    }
    const made: ParsedRate[] = [];
    if (breakCols.length) {
      const breaks: RateBreak[] = [];
      let bad: string | null = null;
      for (const b of breakCols) {
        const v = money(row[b.c]);
        // 0 is how carriers write a break they do not sell: no price, as an empty cell.
        if (v === null || v === 0) continue;
        if (Number.isNaN(v) || v < 0)
          bad = unclear(row[b.c]) ?? `Price not a positive number at +${b.minQty}`;
        else breaks.push({ minQty: b.minQty, priceMinor: minor(v) });
      }
      if (!bad && breaks.some((b, k) => k > 0 && b.priceMinor > breaks[k - 1]!.priceMinor)) {
        bad = 'Weight-break prices must not rise with the weight';
      }
      if (bad) {
        errors.push({ row: line, message: bad });
        return;
      }
      const min = money(cell(row, 'min'));
      if (min !== null && (Number.isNaN(min) || min < 0)) {
        errors.push({ row: line, message: 'Minimum charge is not a positive number' });
        return;
      }
      if (breaks.length > 0)
        made.push({
          ...base,
          service: via ? 'transshipment' : 'direct',
          unit: sheet.mode === 'sea_lcl' ? 'per_wm' : 'per_kg',
          breaks,
          minChargeMinor: min !== null ? minor(min) : null,
          surcharges,
        });
    }
    // A minimum charge belongs to a price per W/M ("Rate per W/M | Min"); a container or truck has none.
    const unitMin = money(cell(row, 'min'));
    if (unitCols.includes('per_wm') && unitMin !== null && (Number.isNaN(unitMin) || unitMin < 0)) {
      errors.push({ row: line, message: 'Minimum charge is not a positive number' });
      return;
    }
    for (const u of unitCols) {
      const v = money(cell(row, u));
      if (v === null || v === 0) continue;
      if (Number.isNaN(v) || v < 0) {
        errors.push({
          row: line,
          message: unclear(cell(row, u)) ?? `Price not a positive number (${u.replace('per_', '')})`,
        });
        return;
      }
      made.push({
        ...base,
        service: cell(row, 'service') || (via ? 'transshipment' : 'direct'),
        unit: u,
        breaks: [{ minQty: 0, priceMinor: minor(v) }],
        minChargeMinor: u === 'per_wm' && unitMin !== null && unitMin > 0 ? minor(unitMin) : null,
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
