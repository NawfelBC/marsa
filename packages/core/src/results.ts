import { durationText } from './reports';
import { addDays, isoWeek, localDateString, weekdayOf, zonedTime } from './time';

// Results, the owner's "what Marsa is worth" page (FEATURES-WOW §4): counts and measured times only. Tasks
// are counted, never turned into hours; the "before Marsa" reply time comes from the baseline captured at
// onboarding, and without one the comparison is hidden rather than invented.

export interface SpeedBucket {
  key: 'fast' | 'medium' | 'slow';
  label: string;
  won: number;
  lost: number;
  /** won ÷ (won + lost), 0–1; null without a decided quote in the bucket. */
  rate: number | null;
}

/** Bucket edges in seconds: under 30 min, 30 min – 4 h, over 4 h (the design's buckets). */
export const SPEED_EDGES = { fast: 30 * 60, slow: 4 * 3600 } as const;

/** Win rate by how fast the first reply went out: quotes with a known reply time and a decided outcome. */
export function winRateBySpeed(
  quotes: Array<{ firstReplySeconds: number | null; outcome: 'won' | 'lost' }>,
): SpeedBucket[] {
  const buckets: SpeedBucket[] = [
    { key: 'fast', label: 'Under 30 min', won: 0, lost: 0, rate: null },
    { key: 'medium', label: '30 min – 4 h', won: 0, lost: 0, rate: null },
    { key: 'slow', label: 'Over 4 h', won: 0, lost: 0, rate: null },
  ];
  for (const q of quotes) {
    if (q.firstReplySeconds === null || q.firstReplySeconds < 0) continue;
    const b =
      q.firstReplySeconds < SPEED_EDGES.fast
        ? buckets[0]!
        : q.firstReplySeconds <= SPEED_EDGES.slow
          ? buckets[1]!
          : buckets[2]!;
    if (q.outcome === 'won') b.won++;
    else b.lost++;
  }
  for (const b of buckets) b.rate = b.won + b.lost > 0 ? b.won / (b.won + b.lost) : null;
  return buckets;
}

/**
 * "Replying in minutes wins 3× more often than replying after 4 hours." Only when both buckets have
 * enough decided quotes to say so (5 each) and the slow one won at least once.
 */
export function speedCallout(buckets: SpeedBucket[], minimum = 5): string | null {
  const fast = buckets.find((b) => b.key === 'fast')!;
  const slow = buckets.find((b) => b.key === 'slow')!;
  if (fast.won + fast.lost < minimum || slow.won + slow.lost < minimum) return null;
  if (fast.rate === null || slow.rate === null || slow.rate === 0 || fast.rate <= slow.rate) return null;
  // Rounded off the float noise first (0.35 ÷ 0.1 is 3.4999…).
  const ratio = Math.round((fast.rate / slow.rate) * 1000) / 1000;
  const words = ratio >= 1.95 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1)}×`;
  return `Replying in minutes wins ${words} more often than replying after 4 hours.`;
}

/** The median first reply against the baseline: "14 min", down from "3 h 20 min"; null without a baseline. */
export function replyAgainstBaseline(
  medianSeconds: number | null,
  baselineSeconds: number | 'not_measured' | 'spot_checks' | undefined,
): { now: string; before: string; faster: string | null } | null {
  if (medianSeconds === null || typeof baselineSeconds !== 'number' || baselineSeconds <= 0) return null;
  const factor = baselineSeconds / Math.max(medianSeconds, 1);
  return {
    now: durationText(medianSeconds),
    before: durationText(baselineSeconds),
    faster: factor >= 1.5 ? `${Math.round(factor)}× faster` : null,
  };
}

/** "14 min" → ["14", "min"], "3 h 20 min" → ["3 h 20", "min"]: the big number and its unit. */
export function splitDuration(text: string): [string, string] {
  const m = /^(.*?)\s*(min|h|s)$/.exec(text);
  return m ? [m[1]!, m[2]!] : [text, ''];
}

/** The ring's segments: the top five crew members, then "Others (n)", with their share in whole percent. */
export function crewShares<K extends string>(
  byCrew: Array<{ key: K; label: string; tasks: number }>,
  top = 5,
): Array<{ key: K | 'others'; label: string; tasks: number; percent: number }> {
  const total = byCrew.reduce((s, c) => s + c.tasks, 0);
  const sorted = [...byCrew].filter((c) => c.tasks > 0).sort((a, b) => b.tasks - a.tasks);
  const head = sorted.slice(0, top);
  const rest = sorted.slice(top);
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  return [
    ...head.map((c) => ({ ...c, percent: pct(c.tasks) })),
    ...(rest.length
      ? [
          {
            key: 'others' as const,
            label: `Others (${rest.length})`,
            tasks: rest.reduce((s, c) => s + c.tasks, 0),
            percent: pct(rest.reduce((s, c) => s + c.tasks, 0)),
          },
        ]
      : []),
  ];
}

/** The busiest day of a period: "Thursday · 640", or null on a period without tasks. */
export function busiestDay(
  perDay: Array<{ date: string; tasks: number }>,
): { date: string; tasks: number } | null {
  const top = perDay.reduce<{ date: string; tasks: number } | null>(
    (m, d) => (m === null || d.tasks > m.tasks ? d : m),
    null,
  );
  return top && top.tasks > 0 ? top : null;
}

export type ResultsPeriodKind = 'week' | 'month' | 'all';

/**
 * The period a Results view covers: the last full ISO week (as the weekly report), this month so far, or
 * everything since go-live (the day after the baseline was measured, else the tenant's start).
 */
export function resultsPeriod(
  kind: ResultsPeriodKind,
  now: Date,
  timeZone: string,
  goLive: string,
): { start: Date; end: Date; label: string } {
  const today = localDateString(now, timeZone);
  if (kind === 'month') {
    const first = `${today.slice(0, 7)}-01`;
    return {
      start: zonedTime(first, '00:00', timeZone),
      end: now,
      label: new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
        new Date(`${first}T12:00:00Z`),
      ),
    };
  }
  if (kind === 'all') {
    const start = goLive < today ? goLive : today;
    return {
      start: zonedTime(start, '00:00', timeZone),
      end: now,
      label: `Since go-live · ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${start}T12:00:00Z`))}`,
    };
  }
  const offset = (['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).indexOf(weekdayOf(today));
  const monday = addDays(today, -offset - 7);
  const sunday = addDays(monday, 6);
  const { week } = isoWeek(monday);
  const d = (x: string) => Number(x.slice(8, 10));
  const mon = (x: string) =>
    new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(`${x}T12:00:00Z`));
  return {
    start: zonedTime(monday, '00:00', timeZone),
    end: zonedTime(addDays(sunday, 1), '00:00', timeZone),
    label: `Week ${week} · ${d(monday)}–${d(sunday)} ${mon(sunday)}`,
  };
}
