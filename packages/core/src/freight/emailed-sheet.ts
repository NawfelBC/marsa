import type { Mode } from '../enums';
import { currencyExponent } from '../format/money';
import type { NormalisedObservation } from '../rate-memory';
import { addDays } from '../time';
import type { ParsedRate } from './rate-import';

// A rate sheet that arrived by email (B281): what code read from it (a saved mapping) or what the AI read
// with evidence and core normalised (`normaliseObservation`), turned into rate rows a person approves as
// "Import this rate sheet?". Pure: only bought prices on known lanes, at or above the accepted confidence,
// still valid today; one sheet per mode. Nothing here is priced or stored.

/** A sheet's mode in words, for its name and the approval ("Air", "Sea FCL"). */
export const SHEET_MODE_WORDS: Record<Mode, string> = {
  air: 'Air',
  sea_fcl: 'Sea FCL',
  sea_lcl: 'Sea LCL',
  road: 'Road',
};

/** Rows one emailed sheet may import (a larger sheet goes through Settings › Rate sheets). */
export const MAX_EMAILED_RATES = 500;

/** An observation with the service it was quoted for when known (a truck type: "40ft flatbed"). */
export type SheetObservation = NormalisedObservation & { service?: string | null };

export interface EmailedSheet {
  mode: Mode;
  /** The currency most rows are in (each row keeps its own). */
  currency: string;
  validFrom: string;
  validTo: string;
  rates: ParsedRate[];
  /** Lanes (origin → destination) in the sheet. */
  lanes: number;
  /** Some rows gave no end date: they run for the default period (rate memory's max age). */
  validToDefaulted: boolean;
}

export type SkipReason = 'sold' | 'low_confidence' | 'no_lane' | 'expired' | 'unverified';

export interface EmailedSheetResult {
  sheets: EmailedSheet[];
  skipped: Partial<Record<SkipReason, number>>;
  truncated: number;
}

const MODE_ORDER: Mode[] = ['air', 'sea_fcl', 'sea_lcl', 'road'];

export function ratesFromObservations(
  observations: readonly SheetObservation[],
  input: { today: string; maxAgeDays: number; accepted: number },
): EmailedSheetResult {
  const skipped: EmailedSheetResult['skipped'] = {};
  const skip = (r: SkipReason) => void (skipped[r] = (skipped[r] ?? 0) + 1);
  const byMode = new Map<Mode, ParsedRate[]>();
  const defaulted = new Set<Mode>();
  let kept = 0;
  let truncated = 0;
  for (const o of observations) {
    if (o.kind !== 'bought') {
      skip('sold');
      continue;
    }
    if (o.confidence < input.accepted) {
      skip('low_confidence');
      continue;
    }
    if (!o.originCode || !o.destinationCode || o.originCode === o.destinationCode) {
      skip('no_lane');
      continue;
    }
    const validFrom = o.validFrom ?? input.today;
    const validTo = o.validTo ?? addDays(input.today, input.maxAgeDays);
    if (validTo < input.today || validTo < validFrom) {
      skip('expired');
      continue;
    }
    if (kept >= MAX_EMAILED_RATES) {
      truncated++;
      continue;
    }
    kept++;
    const rate: ParsedRate = {
      originCode: o.originCode,
      destinationCode: o.destinationCode,
      viaCode: o.viaCode,
      carrierName: o.partyName,
      // The truck type or service as written, so two trucks on one lane stay two prices (B282).
      service: o.service?.trim().slice(0, 60) || (o.viaCode ? 'transshipment' : 'direct'),
      routing: null,
      transitDays: o.transitDays,
      unit: o.unit,
      breaks: [{ minQty: 0, priceMinor: o.priceMinor }],
      minChargeMinor: o.minChargeMinor,
      currency: o.currency,
      surcharges: o.surcharges,
      validFrom,
      validTo,
    };
    byMode.set(o.mode, [...(byMode.get(o.mode) ?? []), rate]);
    if (!o.validTo) defaulted.add(o.mode);
  }
  const sheets = MODE_ORDER.filter((m) => byMode.has(m)).map((mode) => {
    const rates = byMode.get(mode)!;
    const counts = new Map<string, number>();
    for (const r of rates) counts.set(r.currency, (counts.get(r.currency) ?? 0) + 1);
    const currency = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    return {
      mode,
      currency,
      validFrom: rates.map((r) => r.validFrom).sort()[0]!,
      validTo: rates
        .map((r) => r.validTo)
        .sort()
        .at(-1)!,
      rates,
      lanes: new Set(rates.map((r) => `${r.originCode}>${r.destinationCode}`)).size,
      validToDefaulted: defaulted.has(mode),
    };
  });
  return { sheets, skipped, truncated };
}

const squash = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();

/** The numbers written in a text: "1,250.00" and "1.250,00" are 1250, "4.20" is 4.2. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d[\d.,]*\d|\d/g)) {
    const raw = m[0];
    const lastDot = raw.lastIndexOf('.');
    const lastComma = raw.lastIndexOf(',');
    const decimalAt = Math.max(lastDot, lastComma);
    // A separator followed by exactly 3 digits and no other separator kind is a thousands mark.
    const tail = decimalAt >= 0 ? raw.slice(decimalAt + 1) : '';
    const isDecimal = decimalAt >= 0 && tail.length !== 3 ? true : lastDot >= 0 && lastComma >= 0;
    const intPart = (isDecimal ? raw.slice(0, decimalAt) : raw).replace(/[.,]/g, '');
    const value = Number(isDecimal ? `${intPart}.${tail}` : intPart);
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}

/**
 * An AI-read price is kept only when its quote is in the sheet's own text and the quote carries that very
 * number (06 §8: evidence, checked by code). Prices code read with a saved mapping need no quote.
 */
export function priceBackedBySource(
  o: Pick<NormalisedObservation, 'priceMinor' | 'currency' | 'evidence'>,
  sourceText: string,
): boolean {
  const quote = o.evidence.price?.quote;
  if (!quote || quote.trim().length < 1) return false;
  if (!squash(sourceText).includes(squash(quote))) return false;
  const value = o.priceMinor / 10 ** currencyExponent(o.currency);
  return numbersIn(quote).some((n) => Math.abs(n - value) < 1e-6);
}

/**
 * The lane an AI-read price is on, as written in the sheet (B282 review): its origin and destination
 * quotes are both in the sheet's text. With the price check, a price cannot be moved to another lane.
 */
export function laneBackedBySource(o: Pick<NormalisedObservation, 'evidence'>, sourceText: string): boolean {
  const text = squash(sourceText);
  return (['origin', 'destination'] as const).every((k) => {
    const quote = o.evidence[k]?.quote;
    return !!quote && quote.trim().length > 0 && text.includes(squash(quote));
  });
}

/**
 * What an AI-read row may carry into a rate sheet: its checked price on its checked lane. Surcharges and
 * a minimum charge have no checked evidence, so they are left out (a person adds them in Settings).
 */
export function checkedAiRow(o: NormalisedObservation): NormalisedObservation {
  return { ...o, surcharges: [], minChargeMinor: null };
}

const TRUCK =
  /\b((\d+(\.\d+)?\s*(ft|feet|foot|'|′|m)\s*)?(flat\s*-?bed|curtain\s*-?\s*sider|low\s*-?\s*bed|step\s*-?\s*deck|box\s+truck|reefer(\s+truck)?|refrigerated(\s+truck)?|tipper|tanker|trailer)|\d+(\.\d+)?\s*-?\s*(t|ton|tons|tonne|tonnes)\s+(truck|pick\s*-?\s*up|lorry))\b/i;

/** The truck type in a line of a sheet ("40ft flatbed", "3-tonne pickup"), as written; null without one. */
export function truckTypeIn(line: string): string | null {
  const m = TRUCK.exec(line);
  return m ? m[0].replace(/\s+/g, ' ').trim() : null;
}

/**
 * The service a road price is for, read by code from the sheet line that holds the price's own quote
 * (B282): two trucks on one lane stay two prices. Null when the line names no truck.
 */
export function serviceFromSource(
  o: Pick<NormalisedObservation, 'evidence'>,
  sourceText: string,
): string | null {
  const quote = o.evidence.price?.quote;
  if (!quote) return null;
  const q = squash(quote);
  const line = sourceText.split(/\r?\n/).find((l) => squash(l).includes(q));
  return line ? truckTypeIn(line) : null;
}
