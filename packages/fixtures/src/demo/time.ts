import type { AnchorOffset } from '@marsa/core/anchor';

// Seed times are written as the canonical wall clock ("today 08:12", "-7 days 15:10") and stored as an
// offset in minutes from the anchor's "now" (09:46). A reset at another time of day shifts every
// timestamp by the same amount, so ages and order stay coherent (09 §1.3).

export const CANONICAL_NOW_MINUTES = 9 * 60 + 46;

/** `when(0, '08:12')` = today 08:12 at the canonical anchor. */
export function when(days: number, time: string): AnchorOffset {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return { minutes: days * 1440 + h * 60 + m - CANONICAL_NOW_MINUTES };
}

/** `ago(4)` = 4 minutes before now; seconds allowed for sub-minute precision. */
export function ago(minutes: number, seconds = 0): AnchorOffset {
  return { minutes: -minutes, seconds: -seconds };
}

/** Minutes from now of an offset produced by `when`/`ago` (for ordering and window checks). */
export function minutesOf(offset: AnchorOffset): number {
  const o = offset as { days?: number; hours?: number; minutes?: number; seconds?: number };
  return ((o.days ?? 0) * 24 + (o.hours ?? 0)) * 60 + (o.minutes ?? 0) + (o.seconds ?? 0) / 60;
}

/** Canonical local minutes-of-day and day offset of an offset (for "since 07:00" style checks). */
export function wallClock(offset: AnchorOffset): { day: number; minuteOfDay: number } {
  const total = CANONICAL_NOW_MINUTES + minutesOf(offset);
  const day = Math.floor(total / 1440);
  return { day, minuteOfDay: total - day * 1440 };
}
