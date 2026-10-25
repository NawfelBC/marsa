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

/** Numbers written in a text ("18,400", "5,478.50", "٤٢٠"), as numbers. */
export function numbersIn(text: string): number[] {
  return [...normalizeText(text).matchAll(/\d[\d,]*(?:\.\d+)?/g)]
    .map((m) => Number(m[0].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));
}

export function valueInQuote(value: unknown, quote: string): boolean {
  if (typeof value === 'number') return numbersIn(quote).some((n) => Math.abs(n - value) <= 0.01);
  if (typeof value === 'string') {
    const v = normalizeText(value).replace(/[\s\-./]/g, '');
    return normalizeText(quote)
      .replace(/[\s\-./]/g, '')
      .includes(v);
  }
  return true;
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
  options: { sourceText: string | null; validator?: Validator; now: Date },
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
  if (quote && !valueInQuote(field.value, quote)) {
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
