import { addDays, localDateString, localParts, weekdayOf, zonedTime } from './time';

// Periods and wording shared by Mission Control, the brief, reports and seed:verify (02 §2.4). Periods are
// half-open [start, end) and computed in the tenant's time zone; "today" for crew output starts at the
// tenant's workdayStart (D11), every other "today" at local midnight.

export interface Period {
  start: Date;
  end: Date;
}

export type PeriodKind = 'today' | 'week' | 'month';

function hhmm(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** Local midnight today → now. */
export function localDay(now: Date, timeZone: string): Period {
  return { start: zonedTime(localDateString(now, timeZone), '00:00', timeZone), end: now };
}

/**
 * A "so far" period that also takes in what happened up to the real time. A demo tenant's clock can run
 * behind real time (the seed's anchor, 09 §1.3), while rows the crew writes during the demo are stamped
 * with the real time: cut at the demo's "now", they fell in the future and the counts stayed at 0. For
 * every other tenant the two clocks are the same and nothing changes.
 */
export function untilReal(period: Period, realNow: Date): Period {
  return realNow > period.end ? { start: period.start, end: realNow } : period;
}

/**
 * "Today so far" for the live views (Live, Home) on either side of a demo clock (B280). Behind real time it
 * is `untilReal`. Ahead of it ("Advance time"), rows the crew writes now are stamped with the real time,
 * which can fall before the demo's midnight: the start moves back to when the clock was set, so they count
 * and the demo's previous day does not. Equal clocks change nothing.
 */
export function todayAcrossClocks(period: Period, realNow: Date, clockSetAt: Date | null = null): Period {
  if (realNow >= period.end) return untilReal(period, realNow);
  // Ahead: the rows written since the clock was moved count, not the demo's day before (B282 review).
  const since = clockSetAt ?? new Date(period.start.getTime() - (period.end.getTime() - realNow.getTime()));
  return { start: since < period.start ? since : period.start, end: period.end };
}

/** The tenant's workday start today → now (empty before the workday starts). */
export function workdaySoFar(now: Date, timeZone: string, workdayStart: string): Period {
  const start = zonedTime(localDateString(now, timeZone), workdayStart, timeZone);
  return { start: start < now ? start : now, end: now };
}

/** The Monday (ISO week start) of a local date. */
export function weekStartDate(date: string): string {
  const offset = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(date));
  return addDays(date, -offset);
}

/** The whole local Mon–Sun week containing `now` (used by "arriving this week"). */
export function calendarWeek(now: Date, timeZone: string): Period {
  const monday = weekStartDate(localDateString(now, timeZone));
  return {
    start: zonedTime(monday, '00:00', timeZone),
    end: zonedTime(addDays(monday, 7), '00:00', timeZone),
  };
}

/**
 * The crew-output period for the segmented control: Today (from workdayStart), this week so far, this
 * month so far.
 */
export function periodSoFar(kind: PeriodKind, now: Date, timeZone: string, workdayStart: string): Period {
  const today = localDateString(now, timeZone);
  if (kind === 'today') return workdaySoFar(now, timeZone, workdayStart);
  if (kind === 'week') return { start: zonedTime(weekStartDate(today), '00:00', timeZone), end: now };
  return { start: zonedTime(`${today.slice(0, 8)}01`, '00:00', timeZone), end: now };
}

/** The calendar quarter so far (Jan, Apr, Jul, Oct), local time: the Invoices screen's "Quarter". */
export function quarterSoFar(now: Date, timeZone: string): Period {
  const today = localDateString(now, timeZone);
  const month = Number(today.slice(5, 7));
  const first = String(Math.floor((month - 1) / 3) * 3 + 1).padStart(2, '0');
  return { start: zonedTime(`${today.slice(0, 5)}${first}-01`, '00:00', timeZone), end: now };
}

/**
 * The same elapsed window one period earlier, so a partial period is compared like for like: Today vs
 * the same hours last week ("vs last Tuesday"), this week so far vs the previous week up to the same
 * weekday and time, this month so far vs the previous month up to the same day (clamped to its length).
 */
export function previousPeriod(kind: PeriodKind, period: Period, timeZone: string): Period {
  if (kind === 'today' || kind === 'week') {
    return { start: shiftDays(period.start, -7, timeZone), end: shiftDays(period.end, -7, timeZone) };
  }
  return { start: shiftMonths(period.start, -1, timeZone), end: shiftMonths(period.end, -1, timeZone) };
}

function shiftDays(instant: Date, days: number, timeZone: string): Date {
  return zonedTime(addDays(localDateString(instant, timeZone), days), hhmm(instant, timeZone), timeZone);
}

function shiftMonths(instant: Date, months: number, timeZone: string): Date {
  const p = localParts(instant, timeZone);
  const first = new Date(Date.UTC(p.year, p.month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const date = `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(
    Math.min(p.day, lastDay),
  ).padStart(2, '0')}`;
  return zonedTime(date, hhmm(instant, timeZone), timeZone);
}

/** "Good morning/afternoon/evening" by local hour: 05–12, 12–17, 17–05. */
export function greeting(now: Date, timeZone: string): string {
  const { hour } = localParts(now, timeZone);
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "Seven" style words for 0–10, digits (with separators) above. */
export function countWord(n: number, options: { capitalize?: boolean } = {}): string {
  if (Number.isInteger(n) && n >= 0 && n <= 10) {
    const word = WORDS[n]!;
    return options.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word;
  }
  return n.toLocaleString('en-US');
}

/** Elapsed time, compact: "41 s", "12 min", "1 h", "3 h 20 min", "2 d". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d`;
}

/** Age of something for meta lines: "just now", "4 min", "1 h", "2 d" (whole units, rounded down). */
export function ageLabel(from: Date, now: Date): string {
  const seconds = Math.floor((now.getTime() - from.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

export function agoLabel(from: Date, now: Date): string {
  const age = ageLabel(from, now);
  return age === 'just now' ? age : `${age} ago`;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole-number percentage, or null when there is nothing to divide by. */
export function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/** Change against the previous value in whole percent; null when there is no previous value. */
export function deltaPercent(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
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
const DAY_NAMES: Record<string, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/** "29 Oct" in the tenant's time zone. */
export function shortDate(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${p.day} ${MONTHS[p.month - 1]}`;
}

/** "Tuesday, 27 October" in the tenant's time zone. */
export function longDate(instant: Date, timeZone: string): string {
  const date = localDateString(instant, timeZone);
  const p = localParts(instant, timeZone);
  return `${DAY_NAMES[weekdayOf(date)]}, ${p.day} ${MONTHS_LONG[p.month - 1]}`;
}

/** "28 July 2026" from a calendar date (YYYY-MM-DD): due dates on statements and reminders. */
export function fullDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS_LONG[(m ?? 1) - 1]} ${y}`;
}

/** "October": the month's name in the tenant's time zone (the Invoices screen's period control). */
export function monthName(instant: Date, timeZone: string): string {
  return MONTHS_LONG[localParts(instant, timeZone).month - 1]!;
}

/** "Oct": the month's short name in the tenant's time zone. */
export function shortMonthName(instant: Date, timeZone: string): string {
  return MONTHS[localParts(instant, timeZone).month - 1]!;
}

/** Local "HH:mm". */
export function clockTime(instant: Date, timeZone: string): string {
  return hhmm(instant, timeZone);
}

/** The weekday name of an instant ("Tuesday"), for "vs last Tuesday". */
export function weekdayName(instant: Date, timeZone: string): string {
  return DAY_NAMES[weekdayOf(localDateString(instant, timeZone))]!;
}

/** A recurring weekday ("Thursdays"): the weekly report and the operator's quality review. */
export function weekdaysLabel(day: string): string {
  return `${DAY_NAMES[day]!}s`;
}

/** Whether two instants fall on the same local day. */
export function sameLocalDay(a: Date, b: Date, timeZone: string): boolean {
  return localDateString(a, timeZone) === localDateString(b, timeZone);
}

export interface CrewStatus {
  /** Desktop chip ("All 8 crew members working", "Crew on standby · back at 07:00"). */
  text: string;
  /** Phone chip ("8 working", "On standby"). */
  short: string;
  tone: 'ok' | 'muted';
}

/**
 * Mission Control's crew chip (D12, B108). "0 crew members working" beside the day's task count read as
 * if Marsa were switched off: before the working day it says when the crew is back, and later in a day
 * with nothing to do there is no chip at all.
 */
export function crewStatus(
  crew: { hired: number; working: number; continuous: number },
  instant: Date,
  timeZone: string,
  workdayStart: string,
): CrewStatus | null {
  if (crew.hired === 0) return null;
  if (crew.working === 0) {
    return clockTime(instant, timeZone) < workdayStart
      ? { text: `Crew on standby · back at ${workdayStart}`, short: 'On standby', tone: 'muted' }
      : null;
  }
  const all = crew.continuous > 0 && crew.working === crew.continuous && crew.working > 1;
  const text = all
    ? `All ${crew.working} crew members working`
    : `${crew.working} ${crew.working === 1 ? 'crew member' : 'crew members'} working`;
  return { text, short: `${crew.working} working`, tone: 'ok' };
}
