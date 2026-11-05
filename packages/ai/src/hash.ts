import { createHash } from 'node:crypto';
import { hasExplicitDate, normalizeTextDates, shiftTextDates } from './text-dates';

// Stable input hashing for fixture keys (06 §4): keys sorted, long-string whitespace normalised,
// volatile fields ignored, and dates written relative to the demo anchor (D21) so a reset on another
// day still finds the same recording.

const VOLATILE = new Set(['traceId', 'createdAt', 'updatedAt', 'receivedAt', 'id']);
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** "2026-10-27 (Tuesday)": a date with its weekday, as the quote request reader gets "today". */
const DATE_WITH_WEEKDAY = /^(\d{4}-\d{2}-\d{2}) \((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\)$/;
const DAY = 86_400_000;
/**
 * Fields holding what a customer or a document wrote: their dates do not move with the demo (a PDF says
 * 27 October whatever the day), so they are hashed as written.
 */
const VERBATIM = new Set([
  'attachmentsText',
  'bodyText',
  'body',
  'text',
  'message',
  'subject',
  'pageText',
  'pageTexts',
  'question',
  'emailBody',
  'quote',
]);

function anchorOffset(date: Date, anchor: Date, withTime: boolean): string {
  const days = Math.floor((date.getTime() - anchor.getTime()) / DAY);
  const label = days === 0 ? 'anchor' : `anchor${days > 0 ? '+' : ''}${days}d`;
  if (!withTime) return `{{${label}}}`;
  const minutes = Math.round(((date.getTime() - anchor.getTime()) % DAY) / 60_000);
  return `{{${label}${minutes ? ` ${minutes >= 0 ? '+' : ''}${minutes}m` : ''}}}`;
}

const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

function calendarOffset(date: Date, anchor: Date): string {
  const days = Math.round((utcDay(date) - utcDay(anchor)) / DAY);
  return `{{day${days >= 0 ? '+' : ''}${days}}}`;
}

/**
 * The input as hashed: anchor-relative dates, no volatile fields, normalised whitespace. A date with its
 * weekday counts as the date alone, so a demo reset on another weekday finds the same recording (D21);
 * `legacy` hashes it as before, to find recordings made before that rule.
 */
/**
 * Clock words code puts in a prompt input ("13:47 Dubai time today", "13:00 بتوقيت دبي غداً"): they depend
 * on the time of day the demo runs, so they are hashed as a placeholder and the replay puts the current
 * words where the recorded answer quotes them (`Recording.clock`).
 */
export const CLOCK_FIELDS = ['deadline'] as const;
const CLOCK = new Set<string>(CLOCK_FIELDS);

const RR_REF = /\bRR-\d{3,}\b/;
const RR_REF_ALL = /\bRR-\d{3,}\b/g;

export function normalizeForFixture(
  value: unknown,
  anchor: Date | null = null,
  legacy = false,
  key: string | null = null,
  /** Keep attachments' byte sizes (keys before M16 did; a file rendered with the day's dates changes size). */
  keepSizes = false,
): unknown {
  if (value instanceof Date) return anchor ? anchorOffset(value, anchor, true) : value.toISOString();
  if (Array.isArray(value)) return value.map((v) => normalizeForFixture(v, anchor, legacy, key, keepSizes));
  if (typeof value === 'string') {
    if (!legacy && key && CLOCK.has(key)) return `{{${key}}}`;
    // A rate request's reference is a counter (B252): "[RR-1002]" after one reset is "[RR-1004]" after
    // another, so a recorded answer must not depend on it.
    if (!legacy && RR_REF.test(value))
      return normalizeForFixture(value.replace(RR_REF_ALL, 'RR-n'), anchor, legacy, key, keepSizes);
    if (anchor && ISO_DATETIME.test(value))
      // By calendar day: the minutes depend on the time of day the demo was reset at.
      return legacy ? anchorOffset(new Date(value), anchor, true) : calendarOffset(new Date(value), anchor);
    if (anchor && ISO_DATE.test(value)) return anchorOffset(new Date(`${value}T00:00:00Z`), anchor, false);
    const weekday = anchor && !legacy ? DATE_WITH_WEEKDAY.exec(value) : null;
    if (anchor && weekday) return anchorOffset(new Date(`${weekday[1]}T00:00:00Z`), anchor, false);
    // Dates code wrote for people ("arrives Thursday 29 October") move with the demo like the data.
    const text = anchor && !legacy && !(key && VERBATIM.has(key)) ? normalizeTextDates(value, anchor) : value;
    return text.length > 80 ? text.replace(/\s+/g, ' ').trim() : text;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .filter((k) => !VOLATILE.has(k) && (k !== 'sizeBytes' || legacy || keepSizes))
        .sort()
        .map((k) => [
          k,
          normalizeForFixture((value as Record<string, unknown>)[k], anchor, legacy, k, keepSizes),
        ]),
    );
  }
  return value;
}

/**
 * A recorded answer replayed for a demo whose anchor is `days` later (D21): its dates move with it, so
 * "ready tomorrow" read on the recording's day still means tomorrow.
 */
export function shiftAnswerDates(
  value: unknown,
  days: number,
  near: Date = new Date(),
  key: string | null = null,
  /** Found by the key with the written dates moved (B269): the source moved too, so its quotes do. */
  written = false,
): unknown {
  if (days === 0) return value;
  if (Array.isArray(value)) return value.map((v) => shiftAnswerDates(v, days, near, key, written));
  if (typeof value === 'string') {
    if (ISO_DATE.test(value)) {
      const d = new Date(`${value}T00:00:00Z`);
      return Number.isNaN(d.getTime())
        ? value
        : new Date(d.getTime() + days * DAY).toISOString().slice(0, 10);
    }
    if (ISO_DATETIME.test(value)) {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? value : new Date(d.getTime() + days * DAY).toISOString();
    }
    // An evidence quote stays the source's own words; drafts and notes move with the demo.
    return key === 'quote' && !written ? value : shiftTextDates(value, days, near);
  }
  if (value && typeof value === 'object') {
    // An extracted value whose evidence names a date stays as the source says (a PDF's invoice date does
    // not move with the demo); only values read from relative words ("ready tomorrow") move.
    const source = (value as { source?: { quote?: unknown } }).source;
    if (!written && 'value' in value && typeof source?.quote === 'string' && hasExplicitDate(source.quote))
      return value;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, shiftAnswerDates(v, days, near, k, written)]),
    );
  }
  return value;
}

const ISO_IN_TEXT = /\b\d{4}-\d{2}-\d{2}\b/g;

/**
 * The dates the hash keeps as written, moved by `days`: in what a customer or a document wrote, and ISO
 * dates inside code's own text ("paint, ready 2026-11-01"). Hashed as written, they cannot tell a fixed
 * PDF from a demo email rendered from `{{day+N}}` on the day of the reset; the replay tries the key with
 * them moved back to the recordings' day as well (D21, B269). A value that is a date alone is already
 * hashed relative to the anchor and stays.
 */
export function shiftWrittenDates(
  value: unknown,
  days: number,
  near: Date,
  key: string | null = null,
): unknown {
  if (days === 0) return value;
  if (Array.isArray(value)) return value.map((v) => shiftWrittenDates(v, days, near, key));
  if (typeof value === 'string') {
    if (ISO_DATETIME.test(value) || ISO_DATE.test(value) || DATE_WITH_WEEKDAY.test(value)) return value;
    const text = key && VERBATIM.has(key) ? shiftTextDates(value, days, near) : value;
    return text.replace(ISO_IN_TEXT, (iso) => {
      const d = Date.parse(`${iso}T00:00:00Z`);
      return Number.isNaN(d) ? iso : new Date(d + days * DAY).toISOString().slice(0, 10);
    });
  }
  if (value instanceof Date) return value;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, shiftWrittenDates(v, days, near, k)]),
    );
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForFixture(value));
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** sha256(promptKey@version | input | sorted file shas), the fixture key (06 §4). */
export function fixtureKey(args: {
  promptKey: string;
  promptVersion: number;
  input: unknown;
  fileShas?: string[];
  anchor?: Date | null;
  /** The key as computed before the weekday rule (recordings made before M13). */
  legacy?: boolean;
  /** The key as computed before attachment sizes were dropped (recordings made before M16). */
  keepSizes?: boolean;
}): string {
  const input = JSON.stringify(
    normalizeForFixture(args.input, args.anchor ?? null, args.legacy ?? false, null, args.keepSizes ?? false),
  );
  return sha256(
    `${args.promptKey}@${args.promptVersion}|${input}|${[...(args.fileShas ?? [])].sort().join(',')}`,
  );
}
