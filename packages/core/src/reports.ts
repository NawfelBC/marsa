import type { ReportPeriodKind } from './enums';
import type { Rules, TaskAction } from './rules';
import { addDays, isoWeek, weekdayOf, zonedTime } from './time';

// The results report's derived numbers (02 §2.12): the hours of staff time freed (an estimate from the
// tenant's minutes-per-task table) and the "before and after" table against the diagnostic baseline,
// with the change written the way the mockup says it ("14× faster", "+36 points", "every quote").

/** Σ tasks × minutes per task ÷ 60, rounded to whole hours ("~186 h, estimated"). */
export function hoursFreed(
  byAction: Map<string, number>,
  minutesPerTask: Partial<Record<TaskAction, number>>,
): number {
  let minutes = 0;
  for (const [action, n] of byAction) minutes += n * (minutesPerTask[action as TaskAction] ?? 0);
  return Math.round(minutes / 60);
}

export type BaselineValue = number | 'not_measured' | 'spot_checks' | undefined;

export interface BeforeAfterRow {
  key: string;
  label: string;
  before: string;
  now: string;
  change: string | null;
  /** The change is good news (the chip's tone). */
  better: boolean;
}

const pct = (v: number) => `${Math.round(v)}%`;

/** "3 h 20 min", "14 min". */
export function durationText(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export interface PeriodMeasures {
  medianFirstReplySeconds: number | null;
  answeredSameDayPercent: number | null;
  followedUpPercent: number | null;
  documentErrorsCaught: number;
  invoicesCheckedPercent: number | null;
}

/**
 * The table rows (02 §2.12): each measure against its baseline. A measure without a baseline shows
 * "not measured" and its value as new; percentages compare in points; reply time as "N× faster".
 */
export function beforeAfter(
  measures: PeriodMeasures,
  baseline: Record<string, BaselineValue>,
): BeforeAfterRow[] {
  const rows: BeforeAfterRow[] = [];
  const reply = baseline.medianFirstReplySeconds;
  if (measures.medianFirstReplySeconds !== null) {
    const now = measures.medianFirstReplySeconds;
    const before = typeof reply === 'number' ? reply : null;
    const times = before && now > 0 ? Math.round(before / now) : null;
    rows.push({
      key: 'medianFirstReply',
      label: 'Median first reply to a quote request',
      before: before !== null ? durationText(before) : 'not measured',
      now: durationText(now),
      change:
        times && times >= 2
          ? `${times}× faster`
          : before !== null
            ? now <= before
              ? 'faster'
              : 'slower'
            : 'new',
      better: before === null || now <= before,
    });
  }
  /** Percentages compare in points; reaching 100% from below may read as words ("every quote"). */
  const points = (key: string, label: string, now: number | null, everyText: string | null) => {
    if (now === null) return;
    const before = baseline[key];
    const b = typeof before === 'number' ? before : null;
    const diff = b !== null ? Math.round(now - b) : null;
    rows.push({
      key,
      label,
      before: b !== null ? pct(b) : before === 'spot_checks' ? 'spot checks' : 'not measured',
      now: pct(now),
      change:
        everyText && Math.round(now) >= 100 && (b === null || b < 100)
          ? everyText
          : diff !== null
            ? `${diff >= 0 ? '+' : ''}${diff} points`
            : 'new',
      better: b === null || now >= b,
    });
  };
  points(
    'answeredSameDayPercent',
    'Quote requests answered the same day',
    measures.answeredSameDayPercent,
    null,
  );
  points('followedUpPercent', 'Quotes followed up', measures.followedUpPercent, 'every quote');
  const docBefore = baseline.documentErrorsCaught;
  rows.push({
    key: 'documentErrorsCaught',
    label: 'Document errors caught before filing',
    before: typeof docBefore === 'number' ? String(docBefore) : 'not measured',
    now: String(measures.documentErrorsCaught),
    change:
      typeof docBefore === 'number'
        ? `${measures.documentErrorsCaught - docBefore >= 0 ? '+' : ''}${measures.documentErrorsCaught - docBefore}`
        : 'new',
    better: true,
  });
  points(
    'invoicesCheckedPercent',
    'Supplier invoices checked line by line',
    measures.invoicesCheckedPercent,
    'all of them',
  );
  return rows;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "Week 43 · 19 to 25 October" (ISO weeks, 09 §1.4); "October 2026". */
export function periodLabel(kind: ReportPeriodKind, start: string): string {
  if (kind === 'month') return `${MONTHS[Number(start.slice(5, 7)) - 1]} ${start.slice(0, 4)}`;
  const end = addDays(start, 6);
  const day = (d: string) => Number(d.slice(8, 10));
  const month = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1]!;
  const span =
    month(start) === month(end)
      ? `${day(start)} to ${day(end)} ${month(end)}`
      : `${day(start)} ${month(start)} to ${day(end)} ${month(end)}`;
  return `Week ${isoWeek(start).week} · ${span}`;
}

/** The period after `start`: the next Monday, or the 1st of the next month. */
export function periodEnd(kind: ReportPeriodKind, start: string): string {
  if (kind === 'week') return addDays(start, 7);
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/** The period's instants in the tenant's time zone, and the one before it (for "previous" comparisons). */
export function reportPeriods(kind: ReportPeriodKind, start: string, timeZone: string) {
  const end = periodEnd(kind, start);
  const period = { start: zonedTime(start, '00:00', timeZone), end: zonedTime(end, '00:00', timeZone) };
  const previousStart =
    kind === 'week'
      ? addDays(start, -7)
      : new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 2, 1))
          .toISOString()
          .slice(0, 10);
  return { end, period, previous: { start: zonedTime(previousStart, '00:00', timeZone), end: period.start } };
}

/** What a report stores as its figures: the period's numbers, its label and the before-and-after table. */
export function reportMetrics<F extends { measures: PeriodMeasures }>(
  figures: F,
  baseline: Rules['baseline'],
  kind: ReportPeriodKind,
  start: string,
) {
  return {
    ...figures,
    label: periodLabel(kind, start),
    table: beforeAfter(figures.measures, baseline.metrics as Record<string, BaselineValue>),
    baselineFrom: baseline.measuredFrom ?? null,
    baselineTo: baseline.measuredTo ?? null,
  };
}

/** "2026-W43" → the Monday of ISO week 43; "2026-10" → the 1st of October. Null when not a period. */
export function parsePeriod(value: string): { kind: ReportPeriodKind; start: string } | null {
  const week = /^(\d{4})-W(\d{2})$/.exec(value);
  if (week) {
    const year = Number(week[1]);
    const n = Number(week[2]);
    if (n < 1 || n > 53) return null;
    // ISO week 1 holds 4 January.
    const jan4 = `${year}-01-04`;
    const offset = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(jan4));
    return { kind: 'week', start: addDays(addDays(jan4, -offset), (n - 1) * 7) };
  }
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12)
    return { kind: 'month', start: `${value}-01` };
  return null;
}

/** The URL segment of a report period ("2026-W43", "2026-10"). */
export function periodSlug(kind: ReportPeriodKind, start: string): string {
  if (kind === 'month') return start.slice(0, 7);
  // The ISO year: Monday 29 December 2025 starts 2026-W01.
  const { year, week } = isoWeek(start);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
