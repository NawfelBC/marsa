import { addDays, localDateString, localParts, weekdayOf, zonedTime } from './time';

// The demo "today" anchor (09-demo §1.3). Every seeded timestamp is an offset from the anchor, so a reset
// on any day keeps "4 min ago", "arrives in 2 days" and "valid to 31 Oct" coherent with each other.

export interface Anchor {
  /** Local date of "today", YYYY-MM-DD. */
  date: string;
  /** Local time of "now", HH:mm. */
  time: string;
  timeZone: string;
}

/** The moment the Mission Control mockup represents: Tuesday 27 October 2026, 09:46 Dubai. */
export const CANONICAL_ANCHOR: Anchor = { date: '2026-10-27', time: '09:46', timeZone: 'Asia/Dubai' };

/** An offset from the anchor: either a local day + time, or a duration before/after "now". */
export type AnchorOffset =
  { days: number; at: string } | { days?: number; hours?: number; minutes?: number; seconds?: number };

export function anchorNow(anchor: Anchor): Date {
  return zonedTime(anchor.date, anchor.time, anchor.timeZone);
}

/** Resolves an offset to an instant. `{ days: -1, at: '07:30' }` = yesterday 07:30 local. */
export function at(anchor: Anchor, offset: AnchorOffset): Date {
  if ('at' in offset && typeof offset.at === 'string') {
    return zonedTime(addDays(anchor.date, offset.days), offset.at, anchor.timeZone);
  }
  const o = offset as { days?: number; hours?: number; minutes?: number; seconds?: number };
  const ms =
    (((o.days ?? 0) * 24 + (o.hours ?? 0)) * 60 + (o.minutes ?? 0)) * 60_000 + (o.seconds ?? 0) * 1000;
  return new Date(anchorNow(anchor).getTime() + ms);
}

/** The local date `days` from the anchor date, YYYY-MM-DD. */
export function anchorDate(anchor: Anchor, days: number): string {
  return addDays(anchor.date, days);
}

/**
 * The anchor for "now" (rounded down to the minute). With `workingDay`, a weekend or holiday moves back
 * to the most recent Tuesday-to-Thursday style working day at the same time of day (09 §1.3).
 */
export function anchorFromInstant(
  instant: Date,
  timeZone: string,
  options: { workingDay?: boolean } = {},
): Anchor {
  const p = localParts(instant, timeZone);
  let date = localDateString(instant, timeZone);
  if (options.workingDay) {
    while (!['tue', 'wed', 'thu'].includes(weekdayOf(date))) date = addDays(date, -1);
  }
  return { date, time: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`, timeZone };
}

/** Parses `2026-10-27` or `2026-10-27T09:46` (local to `timeZone`). A bare date keeps the canonical 09:46. */
export function parseAnchor(value: string, timeZone: string): Anchor {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?$/.exec(value.trim());
  if (!match) throw new Error(`Invalid anchor "${value}": use YYYY-MM-DD or YYYY-MM-DDTHH:mm`);
  return { date: match[1]!, time: match[2] ?? CANONICAL_ANCHOR.time, timeZone };
}
