import { isValidAwbNumber, isValidContainerNumber } from '@marsa/core/refs';

// Evidence verification (06-ai-layer §8.2) and the number guard for drafts (§6 step 10). The model's
// confidence is only a starting point: quotes must be found in the source, values must be in their
// quotes, references must pass their check digits, and drafts may only contain numbers code supplied.

const DIACRITICS = /[ً-ٰٟـ]/g;

/** Case, whitespace, Arabic diacritics and tatweel removed; Arabic-Indic digits made Western. */
export function normalizeText(text: string): string {
  return (
    text
      .replace(DIACRITICS, '')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      // Arabic thousands and decimal separators ("٥٬٤٧٨٫٥٠" is 5,478.50).
      .replace(/٬/g, ',')
      .replace(/٫/g, '.')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
  );
}

const tokens = (text: string) =>
  normalizeText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);

/**
 * Whether the quote appears in the source: exact containment after normalisation, or at least 90 % of
 * its words present in the source (fuzzy containment ≥ 0.9, tolerant of line breaks and hyphenation).
 */
export function quoteFound(source: string, quote: string): boolean {
  const s = normalizeText(source);
  const q = normalizeText(quote);
  if (q === '') return false;
  if (s.includes(q)) return true;
  const sourceTokens = new Set(tokens(source));
  const quoteTokens = tokens(quote);
  if (quoteTokens.length === 0) return false;
  return quoteTokens.filter((t) => sourceTokens.has(t)).length / quoteTokens.length >= 0.9;
}

/** Arabic-Indic digits and separators made Western; no-break spaces kept (they group thousands). */
const westernDigits = (text: string) =>
  text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٬/g, ',')
    .replace(/٫/g, '.');

// A number with its separators: dots, commas, apostrophes and no-break or narrow no-break spaces between
// digits, or plain spaces grouping thousands before a decimal comma ("1 200,50").
const NUMBER = /\d{1,3}(?: \d{3})+,\d{1,2}(?!\d)|\d+(?:[.,'’\u00a0\u202f]\d+)*/g;

/**
 * The readings of one written number (B153), the likeliest first. With both a dot and a comma, the last
 * is the decimal ("1.200,50" and "1,200.50" are both 1,200.5); spaces and apostrophes group thousands; a
 * separator used more than once groups thousands. A lone dot or comma before exactly three digits is
 * ambiguous ("1,200" is 1,200 in English, "1.200" 1,200 in German): both readings, the comma as thousands
 * and the dot as decimal first, as written in English.
 */
function readings(raw: string): number[][] {
  const seps = [...raw.matchAll(/[^\d]/g)].map((m) => m[0]);
  if (seps.length === 0) return [[Number(raw)]];
  const groups = raw.split(/[^\d]/);
  const last = seps.at(-1)!;
  const tail = groups.at(-1)!;
  const thousands = (sep: string[]) => sep.every((c) => !'.,'.includes(c)) || new Set(sep).size === 1;
  const grouped = groups.slice(1).every((g) => g.length === 3) && groups[0]!.length <= 3;
  const join = (decimal: boolean) => {
    const int = (decimal ? groups.slice(0, -1) : groups).join('');
    return Number(decimal ? `${int}.${tail}` : int);
  };
  const decimalMark = '.,'.includes(last) && seps.filter((c) => c === last).length === 1;
  if (decimalMark && new Set(seps.filter((c) => '.,'.includes(c))).size === 2) {
    // "1.200,50": the other separators must group thousands.
    return groups.slice(1, -1).every((g) => g.length === 3) ? [[join(true)]] : plain(raw);
  }
  if (decimalMark && seps.length > 1) {
    // "1 200,50", "1'200.5": thousands by space or apostrophe, then the decimal.
    return groups.slice(1, -1).every((g) => g.length === 3) && thousands(seps.slice(0, -1))
      ? [[join(true)]]
      : plain(raw);
  }
  if (decimalMark) {
    if (tail.length !== 3) return [[join(true)]];
    return [last === ',' ? [join(false), join(true)] : [join(true), join(false)]];
  }
  // "1,234,567", "1.234.567", "1 234", "1'234": thousands, when the groups are of three.
  return grouped && thousands(seps) ? [[join(false)]] : plain(raw);
}

/** Not one grouped number ("27.10.2026"): each run of digits, with at most one decimal part. */
const plain = (raw: string) => [...raw.matchAll(/\d+(?:\.\d+)?/g)].map((m) => [Number(m[0])]);

/** Each number written in a text, with its readings ("18,400" → [18400, 18.4]). */
function writtenNumbers(text: string): number[][] {
  return [...westernDigits(text).matchAll(NUMBER)].flatMap((m) => readings(m[0]));
}

/**
 * Numbers written in a text ("18,400", "5,478.50", "1.200,50", "1 200,50", "٤٢٠"), as numbers: the
 * likeliest reading of each.
 */
export function numbersIn(text: string): number[] {
  return writtenNumbers(text)
    .map((r) => r[0]!)
    .filter((n) => Number.isFinite(n));
}

const LB_TO_KG = 0.45359237;

/**
 * Whether the value is in its quote. A number matches any reading of a number written there. A weight in
 * kilograms (`kilograms`) quoted in pounds must hold the converted weight, rounded to the kilogram at
 * most: "2,205 LBS" is not evidence for 2,205 kg (B153).
 */
export function valueInQuote(value: unknown, quote: string, options: { kilograms?: boolean } = {}): boolean {
  if (typeof value === 'number') {
    const all = writtenNumbers(quote).flat().filter(Number.isFinite);
    if (options.kilograms && /\blbs?\b|\bpounds?\b/i.test(quote))
      return all.some((n) => Math.abs(n * LB_TO_KG - value) <= 1);
    return all.some((n) => Math.abs(n - value) <= 0.01);
  }
  if (typeof value === 'string') {
    const v = normalizeText(value).replace(/[\s\-./]/g, '');
    return normalizeText(quote)
      .replace(/[\s\-./]/g, '')
      .includes(v);
  }
  return true;
}

// Day counts written as words ("two days", "يومان", "ثلاثة أيام"): only for a count of days, never an amount.
const DAY_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  واحد: 1,
  يومان: 2,
  يومين: 2,
  ثلاثة: 3,
  ثلاث: 3,
  أربعة: 4,
  أربع: 4,
  خمسة: 5,
  خمس: 5,
  ستة: 6,
  ست: 6,
  سبعة: 7,
  سبع: 7,
  ثمانية: 8,
  ثماني: 8,
  تسعة: 9,
  تسع: 9,
  عشرة: 10,
  عشر: 10,
};

/** The day counts a quote writes as words, in English or Arabic ("transit two days", "مدة النقل يومان"). */
export function dayCountsIn(quote: string): number[] {
  return quote
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .flatMap((w) => {
      const n = DAY_WORDS[w] ?? (w.startsWith('و') ? DAY_WORDS[w.slice(1)] : undefined);
      return n === undefined ? [] : [n];
    });
}

export type Validator = 'container' | 'awb' | 'trn' | 'date';

const TWO_YEARS = 2 * 365 * 86_400_000;

function validatorPenalty(validator: Validator | undefined, value: unknown, now: Date): number {
  if (!validator || value === null || value === undefined) return 1;
  const text = String(value);
  switch (validator) {
    case 'container':
      return isValidContainerNumber(text) ? 1 : 0.4;
    case 'awb':
      return isValidAwbNumber(text) ? 1 : 0.4;
    case 'trn':
      return /^\d{15}$/.test(text.replace(/\s/g, '')) ? 1 : 0.6;
    case 'date': {
      const t = new Date(text).getTime();
      return Number.isFinite(t) && Math.abs(t - now.getTime()) <= TWO_YEARS ? 1 : 0.6;
    }
  }
}

export interface FieldEvidence {
  value: unknown;
  confidence: number;
  source: { quote: string | null; page: number | null };
}

export interface CheckedField {
  confidence: number;
  flags: Array<'evidence_not_found' | 'value_not_in_quote' | 'validator_failed'>;
}

/**
 * Combined confidence of one field. `sourceText` is null for scanned documents without a text layer,
 * where the quote check is skipped.
 */
export function checkField(
  field: FieldEvidence,
  options: { sourceText: string | null; validator?: Validator; now: Date; kilograms?: boolean },
): CheckedField {
  let confidence = field.confidence;
  const flags: CheckedField['flags'] = [];
  if (field.value === null) return { confidence, flags };
  const quote = field.source.quote;
  if (options.sourceText !== null) {
    if (!quote || !quoteFound(options.sourceText, quote)) {
      confidence *= 0.5;
      flags.push('evidence_not_found');
    }
  }
  if (quote && !valueInQuote(field.value, quote, { kilograms: options.kilograms === true })) {
    confidence *= 0.7;
    flags.push('value_not_in_quote');
  }
  const penalty = validatorPenalty(options.validator, field.value, options.now);
  if (penalty < 1) {
    confidence *= penalty;
    flags.push('validator_failed');
  }
  return { confidence: Math.round(confidence * 1000) / 1000, flags };
}

/** A document's confidence: the minimum over its critical fields (not the average). */
export function overallConfidence(fieldConfidences: number[]): number {
  return fieldConfidences.length === 0 ? 0 : Math.min(...fieldConfidences);
}

/**
 * The number guard for drafts: every number in the text must be one code supplied (amounts, weights,
 * dates, references). Returns the numbers that are not grounded.
 */
export function ungroundedNumbers(text: string, allowed: Array<number | string>): number[] {
  const grounded = new Set<number>();
  for (const a of allowed) {
    if (typeof a === 'number') grounded.add(Math.round(a * 100) / 100);
    else for (const n of numbersIn(a)) grounded.add(Math.round(n * 100) / 100);
  }
  return numbersIn(text).filter((n) => !grounded.has(Math.round(n * 100) / 100));
}
