import { containerCheckDigit, isValidAwbNumber } from '@marsa/core/refs';
import { normalizeText, quoteFound, valueInQuote } from './evidence';
import type { z } from 'zod';
import type { CorrectionDraft, CorrectionDraftInput, DocumentIdentification } from './schemas/documents';
import { CRITICAL_FIELDS } from './schemas/documents';

// Post-checks for document prompts (06 §8.2 validators, §10 post-checks): code checks the model's
// output; a check that fails either lowers a field's confidence or rejects the answer (one repair).

type Field = { value: unknown; confidence: number; source: { quote: string | null; page: number | null } };
const isField = (v: unknown): v is Field =>
  Boolean(v) && typeof v === 'object' && 'confidence' in (v as object) && 'value' in (v as object);

/** The fields at a path with `*` over lists ("containers.*.number"). */
export function fieldsAt(data: unknown, path: string): Field[] {
  const walk = (current: unknown, keys: string[]): unknown[] => {
    if (keys.length === 0) return [current];
    const [key, ...rest] = keys as [string, ...string[]];
    if (key === '*') return Array.isArray(current) ? current.flatMap((c) => walk(c, rest)) : [];
    if (!current || typeof current !== 'object') return [];
    return walk((current as Record<string, unknown>)[key], rest);
  };
  return walk(data, path.split('.')).filter(isField);
}

const PLAUSIBLE_DAYS = 730;

/**
 * Validators on an extraction, in place on a copy: a container number with a wrong check digit (× 0.4),
 * an AWB failing mod 7 (× 0.4), a date more than two years from today (× 0.6). Returns the document's
 * confidence: the minimum over its critical fields that have a value (06 §8.2).
 */
export function checkExtraction<T>(docType: string, data: T, now: Date): { data: T; confidence: number } {
  const copy = structuredClone(data) as T;
  const lower = (f: Field, factor: number) => {
    f.confidence = Math.round(f.confidence * factor * 1000) / 1000;
  };
  for (const f of [
    ...fieldsAt(copy, 'containers.*.number'),
    ...fieldsAt(copy, 'containerNumbers.*'),
    ...fieldsAt(copy, 'containers.*'),
  ]) {
    if (typeof f.value !== 'string') continue;
    const v = f.value.toUpperCase().replace(/[\s-]/g, '');
    if (!/^[A-Z]{4}\d{7}$/.test(v) || containerCheckDigit(v.slice(0, 10)) !== Number(v[10])) lower(f, 0.4);
  }
  for (const f of fieldsAt(copy, 'awbNumber')) {
    if (typeof f.value === 'string' && !isValidAwbNumber(f.value.replace(/\D/g, ''))) lower(f, 0.4);
  }
  for (const path of ['issueDate', 'onBoardDate', 'invoiceDate', 'date', 'eta', 'validUntil']) {
    for (const f of fieldsAt(copy, path)) {
      if (typeof f.value !== 'string') continue;
      const t = Date.parse(f.value);
      if (Number.isNaN(t) || Math.abs(t - now.getTime()) > PLAUSIBLE_DAYS * 86_400_000) lower(f, 0.6);
    }
  }
  return { data: copy, confidence: documentConfidence(docType, copy) };
}

/** The minimum over the critical fields that have a value (06 §8.2); 0.5 when none has one. */
export function documentConfidence(docType: string, data: unknown): number {
  const key = docType === 'sea_waybill' ? 'bill_of_lading' : docType;
  const critical = (CRITICAL_FIELDS[key] ?? [])
    .flatMap((p) => fieldsAt(data, p))
    .filter((f) => f.value !== null);
  return critical.length ? Math.min(...critical.map((f) => f.confidence)) : 0.5;
}

/** Every field of an extraction with its path ("containers.0.number"). */
function allFields(data: unknown, path: string[] = []): Array<{ path: string[]; field: Field }> {
  if (isField(data)) return [{ path, field: data }];
  if (Array.isArray(data)) return data.flatMap((d, i) => allFields(d, [...path, String(i)]));
  if (data && typeof data === 'object') {
    return Object.entries(data).flatMap(([k, v]) => allFields(v, [...path, k]));
  }
  return [];
}

// Fields whose value must be visible in its quote: numbers and references. Names, dates and countries
// are normalised by the model ("United Arab Emirates" → "AE"), so their value need not be in the quote.
const REFERENCE_KEYS = new Set([
  'blNumber',
  'awbNumber',
  'hawbNumber',
  'invoiceNumber',
  'invoiceReference',
  'certificateNumber',
  'doNumber',
  'number',
  'seal',
  'containerNumbers',
  'sealNumbers',
  'containers',
  'hsCode',
  'hsCodes',
]);

/** Numbers in a quote, read both ways ("18,400.000" and "18.400,000"), and as kg from lbs or tonnes. */
function quoteNumbers(quote: string): Array<{ n: number; converted: boolean }> {
  const text = normalizeText(quote);
  const read: number[] = [];
  for (const m of text.matchAll(/\d[\d,.' ]*\d|\d/g)) {
    const raw = m[0].replace(/[' ]/g, '');
    read.push(Number(raw.replace(/,/g, '')), Number(raw.replace(/\./g, '').replace(',', '.')));
  }
  const direct = read.filter(Number.isFinite);
  const factors = [
    ...(/\blbs?\b|pounds?/.test(text) ? [0.45359237] : []),
    ...(/\b(mt|tonnes?|tons?)\b/.test(text) ? [1000] : []),
  ];
  return [
    ...direct.map((n) => ({ n, converted: false })),
    ...factors.flatMap((f) => direct.map((n) => ({ n: n * f, converted: true }))),
  ];
}

function numberInQuote(value: number, quote: string, kilograms: boolean): boolean {
  // A kilogram field quoted in pounds or tonnes must hold the converted number (02 §3.2 edge case 6): the
  // raw "40,000" of "40,000 LBS" is not a weight in kilograms.
  const otherUnit = kilograms && /\blbs?\b|pounds?|\b(mt|tonnes?|tons?)\b/i.test(quote);
  // A converted weight is rounded by the model, so it may be up to 1 kg off.
  return quoteNumbers(quote).some(
    ({ n, converted }) =>
      (!otherUnit || converted) &&
      Math.abs(n - value) <= Math.max(0.01, converted ? 1 : 0, Math.abs(value) * 0.0001),
  );
}

export type EvidenceFlag = 'evidence_not_found' | 'value_not_in_quote';

/**
 * The evidence checks of 06 §8.2 on an extraction: a quote not found in the file's text layer × 0.5
 * (skipped when the file has none: scans and images), a number or reference not in its own quote × 0.7.
 * Returns a copy with the combined confidences, the flags per field and the document confidence.
 */
export function verifyEvidence<T>(
  docType: string,
  data: T,
  pageTexts: string[] | null,
): { data: T; confidence: number; flags: Array<{ path: string; flag: EvidenceFlag }> } {
  const copy = structuredClone(data) as T;
  const text = pageTexts?.join('\n') ?? null;
  const flags: Array<{ path: string; flag: EvidenceFlag }> = [];
  for (const { path, field } of allFields(copy)) {
    if (field.value === null) continue;
    const quote = field.source?.quote ?? null;
    let factor = 1;
    if (text !== null && (!quote || !quoteFound(text, quote))) {
      factor *= 0.5;
      flags.push({ path: path.join('.'), flag: 'evidence_not_found' });
    }
    const checked = typeof field.value === 'number' || path.some((k) => REFERENCE_KEYS.has(k));
    if (quote && checked) {
      const inQuote =
        typeof field.value === 'number'
          ? numberInQuote(field.value, quote, /Kg/.test(path.at(-1) ?? ''))
          : valueInQuote(field.value, quote);
      if (!inQuote) {
        factor *= 0.7;
        flags.push({ path: path.join('.'), flag: 'value_not_in_quote' });
      }
    }
    if (factor < 1) field.confidence = Math.round(field.confidence * factor * 1000) / 1000;
  }
  return { data: copy, confidence: documentConfidence(docType, copy), flags };
}

type Identification = z.infer<typeof DocumentIdentification>;

/**
 * Page ranges lie within 1..pageCount and never overlap (rejected otherwise); pages no document claims
 * become `other` (06 §10).
 */
export function checkIdentification(
  data: Identification,
  pageCount: number,
): { ok: true; data: Identification; confidence: number } | { ok: false; reason: string } {
  const docs = [...data.documents].sort((a, b) => a.pageStart - b.pageStart);
  for (const d of docs) {
    if (d.pageStart < 1 || d.pageEnd > pageCount || d.pageStart > d.pageEnd) {
      return { ok: false, reason: `Page range ${d.pageStart}-${d.pageEnd} is outside 1-${pageCount}` };
    }
  }
  for (let i = 1; i < docs.length; i++) {
    if (docs[i]!.pageStart <= docs[i - 1]!.pageEnd) {
      return { ok: false, reason: `Page ranges overlap at page ${docs[i]!.pageStart}` };
    }
  }
  const filled: Identification['documents'] = [];
  let next = 1;
  for (const d of docs) {
    if (d.pageStart > next) {
      filled.push({
        docType: 'other',
        pageStart: next,
        pageEnd: d.pageStart - 1,
        isDraft: false,
        title: null,
        confidence: 1,
      });
    }
    filled.push(d);
    next = d.pageEnd + 1;
  }
  if (next <= pageCount) {
    filled.push({
      docType: 'other',
      pageStart: next,
      pageEnd: pageCount,
      isDraft: false,
      title: null,
      confidence: 1,
    });
  }
  const confidence = docs.length ? Math.min(...docs.map((d) => d.confidence)) : 0;
  return { ok: true, data: { ...data, documents: filled }, confidence };
}

const numbersIn = (text: string) =>
  [...text.matchAll(/\d[\d,.]*\d|\d/g)].map((m) => m[0].replace(/,/g, '').replace(/\.0+$/, ''));

/**
 * The number guard (06 §10, §4.6): every number in the draft must come from the input (the mismatching
 * values, the shipment reference, the signature). An invented number rejects the draft.
 */
export function checkCorrectionDraft(
  data: z.infer<typeof CorrectionDraft>,
  input: z.input<typeof CorrectionDraftInput>,
): { ok: true } | { ok: false; reason: string } {
  const allowed = new Set(
    numbersIn(
      [
        input.shipmentRef,
        input.reference ?? '',
        input.signature,
        input.recipient.name,
        ...input.mismatches.flatMap((m) => [
          m.field,
          m.message,
          ...m.values.map((v) => `${v.docType} ${v.value}`),
          m.suggestedValue ?? '',
        ]),
      ].join(' '),
    ),
  );
  const unknown = numbersIn(`${data.subject}\n${data.body}`).filter((n) => !allowed.has(n));
  return unknown.length
    ? { ok: false, reason: `Numbers not in the input: ${[...new Set(unknown)].join(', ')}` }
    : { ok: true };
}
