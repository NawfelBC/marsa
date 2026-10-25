import { containerCheckDigit, isValidAwbNumber } from './refs';

// Reference extraction for email linking (02 §3.1 step 5, 03-freight-domain): every pattern normalises
// to uppercase without spaces or dashes, numbers with check digits are validated, and broad patterns
// (B/L, booking) count only next to their keyword or when equal to a stored value (decided by the
// caller). Deterministic and pure: the same text always gives the same candidates.

export type RefKind = 'shipment_ref' | 'container' | 'bl' | 'awb' | 'booking' | 'quote' | 'custom';

/** Strength order for linking: tenant ref > container > B/L > AWB > booking (02 §3.1). */
export const REF_STRENGTH: Record<RefKind, number> = {
  shipment_ref: 50,
  container: 40,
  bl: 30,
  awb: 20,
  booking: 10,
  custom: 25,
  quote: 0,
};

export interface RefCandidate {
  kind: RefKind;
  /** Normalised: uppercase, no spaces or dashes ("MSCU6612083", "KCS10318"). */
  value: string;
  /** As written in the text. */
  raw: string;
  index: number;
  strength: number;
  /** For broad patterns: the keyword ("B/L", "booking") stood right before it. */
  keyword: boolean;
  /** For custom patterns: the tenant's pattern name. */
  patternName?: string;
}

export interface CustomRefPattern {
  name: string;
  regex: string;
  strength: number;
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';

/** Arabic-Indic and Persian digits as ASCII (02 §3.1 edge case 5). */
export function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => {
    const a = ARABIC_INDIC.indexOf(d);
    return String(a >= 0 ? a : EASTERN_ARABIC_INDIC.indexOf(d));
  });
}

/** Uppercase without spaces, dashes, dots or slashes: the lookup key for every reference. */
export function normalizeRefKey(value: string): string {
  return normalizeDigits(value)
    .toUpperCase()
    .replace(/[\s\-./]/g, '');
}

const FORWARD_MARKER = /^\s*(-{2,}\s*forwarded message\s*-{2,}|begin forwarded message:)/i;
const REPLY_MARKER = /^\s*-{2,}\s*original message\s*-{2,}/i;
const HEADER_LINE =
  /^\s*(From|Date|Sent|To|Cc|Subject|De|Envoyé|À|Objet|Wysłane|من|التاريخ|تاريخ الإرسال|أرسل|إلى|نسخة|الموضوع)\s*:/i;
const FROM_LINE = /^\s*(From|De|من)\s*:/i;
const SENT_LINE = /^\s*(Sent|Date|Envoyé|التاريخ|تاريخ الإرسال|أرسل|Wysłane)\s*:/i;

/**
 * The part of an email worth reading (02 §3.1 step 5, 10-testing §5 edge case 3): quoted lines (">") and
 * reply history ("On … wrote:", "-----Original Message-----", a "From: … Sent:" block) are removed. A
 * forward is different: the forwarded email is its content ("please price the request below"), so the
 * forwarded text is kept without its header block. A subject starting with "Fwd:" marks the first
 * "From: … Sent:" block as a forward too (Outlook writes forwards that way).
 */
export function stripQuotedHistory(body: string, options: { subject?: string | null } = {}): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let outlookForward = /^\s*(fwd?|tr|wg)\s*:/i.test(options.subject ?? '');
  const skipHeaders = (from: number) => {
    let j = from;
    while (j < lines.length && (HEADER_LINE.test(lines[j]!) || lines[j]!.trim() === '')) j++;
    return j - 1;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1] ?? '';
    if (FORWARD_MARKER.test(line)) {
      i = skipHeaders(i + 1);
      continue;
    }
    if (REPLY_MARKER.test(line)) break;
    if (/^\s*On .{3,200} wrote:\s*$/i.test(line)) break;
    if (FROM_LINE.test(line) && SENT_LINE.test(next)) {
      if (!outlookForward) break;
      outlookForward = false;
      i = skipHeaders(i);
      continue;
    }
    if (/^\s*_{8,}\s*$/.test(line) && outlookForward) continue;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const BL_KEYWORD =
  /(?:\bB\/L|\bBL|\bBill of Lading|\bMBL|\bHBL|\bMB\/L|\bHB\/L)\s*(?:No\.?|Number|#)?\s*[:#.]?\s*$/i;
const BOOKING_KEYWORD =
  /(?:\bbooking(?:\s*(?:no\.?|number|ref(?:erence)?|#))?|\bBKG(?:\s*(?:no\.?|#))?)\s*[:#.]?\s*$/i;

function keywordBefore(text: string, index: number, keyword: RegExp): boolean {
  return keyword.test(text.slice(Math.max(0, index - 40), index));
}

/**
 * Every reference candidate in a text (subject, body without history, attachment names). Containers
 * and AWBs with a wrong check digit are dropped (edge case 6); duplicates of the same value keep the
 * first occurrence.
 */
export function extractReferences(
  input: string,
  options: { tenantPrefix: string; customPatterns?: CustomRefPattern[] },
): RefCandidate[] {
  const text = normalizeDigits(input);
  const found: RefCandidate[] = [];
  const add = (c: Omit<RefCandidate, 'strength'> & { strength?: number }) =>
    found.push({ ...c, strength: c.strength ?? REF_STRENGTH[c.kind] });

  const prefix = options.tenantPrefix.trim().toUpperCase();
  if (prefix) {
    const shipmentRef = new RegExp(`\\b${escapeRegex(prefix)}[-\\s]?(\\d{4,6})\\b`, 'gi');
    for (const m of text.matchAll(shipmentRef)) {
      add({ kind: 'shipment_ref', value: `${prefix}${m[1]}`, raw: m[0], index: m.index, keyword: false });
    }
  }

  const containerSpans: Array<[number, number]> = [];
  for (const m of text.matchAll(/\b([A-Z]{3})([UJZ])\s?(\d{6})\s?(\d)\b/gi)) {
    const value = `${m[1]}${m[2]}${m[3]}`.toUpperCase();
    if (containerCheckDigit(value) !== Number(m[4])) continue;
    containerSpans.push([m.index, m.index + m[0].length]);
    add({ kind: 'container', value: `${value}${m[4]}`, raw: m[0], index: m.index, keyword: false });
  }

  for (const m of text.matchAll(/\b(\d{3})[-\s]?(\d{4})\s?(\d{4})\b/g)) {
    const value = `${m[1]}${m[2]}${m[3]}`;
    if (!isValidAwbNumber(value)) continue;
    add({ kind: 'awb', value, raw: m[0], index: m.index, keyword: false });
  }

  const shipmentPrefix = prefix ? new RegExp(`^${escapeRegex(prefix)}\\d`) : null;
  for (const m of text.matchAll(/\b([A-Z]{4})([A-Z0-9]{6,12})\b/g)) {
    const value = `${m[1]}${m[2]}`;
    // Containers and the tenant's own refs are not B/Ls; a B/L needs at least one digit.
    if (containerSpans.some(([a, b]) => m.index >= a && m.index < b)) continue;
    if (shipmentPrefix?.test(value) || !/\d/.test(m[2]!)) continue;
    add({ kind: 'bl', value, raw: m[0], index: m.index, keyword: keywordBefore(text, m.index, BL_KEYWORD) });
  }

  for (const m of text.matchAll(/\b([A-Z0-9]{6,12})\b/gi)) {
    if (!/\d/.test(m[1]!) || !keywordBefore(text, m.index, BOOKING_KEYWORD)) continue;
    add({ kind: 'booking', value: m[1]!.toUpperCase(), raw: m[0], index: m.index, keyword: true });
  }

  for (const m of text.matchAll(/\bQ-(\d{3,6})\b/gi)) {
    add({ kind: 'quote', value: `Q${m[1]}`, raw: m[0], index: m.index, keyword: false });
  }

  for (const p of options.customPatterns ?? []) {
    let re: RegExp;
    try {
      re = new RegExp(p.regex, 'gi');
    } catch {
      continue;
    }
    for (const m of text.matchAll(re)) {
      // A pattern that matches the empty string yields nothing (and must not look like a reference).
      if (!(m[1] ?? m[0]).trim()) continue;
      add({
        kind: 'custom',
        value: normalizeRefKey(m[1] ?? m[0]),
        raw: m[0],
        index: m.index,
        keyword: false,
        strength: p.strength,
        patternName: p.name,
      });
    }
  }

  const seen = new Set<string>();
  return found
    .sort((a, b) => a.index - b.index)
    .filter((c) => {
      const key = `${c.kind}:${c.value}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** At most this many booking-like tokens are looked up (a huge body must not produce thousands). */
export const MAX_BOOKING_TOKENS = 200;

/** Booking-like tokens (alphanumeric 6–12 with a digit) for matching stored booking numbers. */
export function bookingTokens(input: string): string[] {
  const text = normalizeDigits(input);
  return [
    ...new Set(
      [...text.matchAll(/\b([A-Z0-9]{6,12})\b/gi)]
        .map((m) => m[1]!.toUpperCase())
        .filter((t) => /\d/.test(t)),
    ),
  ].slice(0, MAX_BOOKING_TOKENS);
}

export interface RefHit {
  kind: RefKind;
  strength: number;
  /** Shipments whose stored references equal the candidate. */
  shipmentIds: string[];
}

export type LinkDecision =
  | { decision: 'link'; shipmentId: string; kind: RefKind; alsoMentioned: string[] }
  | { decision: 'ambiguous'; candidates: string[] }
  | { decision: 'none' };

/**
 * The shipment an email belongs to (02 §3.1 step 5): one shipment across all hits → that one; several
 * → the strongest kind decides; when the strongest still names several → ambiguous (a person chooses).
 * Other shipments named by weaker references are "also mentioned" (edge case 2).
 */
export function chooseShipment(hits: RefHit[]): LinkDecision {
  const useful = hits.filter((h) => h.shipmentIds.length > 0 && h.strength > 0);
  if (useful.length === 0) return { decision: 'none' };
  const all = [...new Set(useful.flatMap((h) => h.shipmentIds))];
  const top = Math.max(...useful.map((h) => h.strength));
  const strongest = [...new Set(useful.filter((h) => h.strength === top).flatMap((h) => h.shipmentIds))];
  if (all.length === 1)
    return { decision: 'link', shipmentId: all[0]!, kind: useful[0]!.kind, alsoMentioned: [] };
  if (strongest.length > 1) return { decision: 'ambiguous', candidates: strongest };
  const chosen = strongest[0]!;
  return {
    decision: 'link',
    shipmentId: chosen,
    kind: useful.find((h) => h.strength === top)!.kind,
    alsoMentioned: all.filter((id) => id !== chosen),
  };
}
