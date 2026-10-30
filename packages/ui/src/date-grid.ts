// Calendar-date maths for DateInput. Dates are ISO `YYYY-MM-DD` strings handled as plain calendar days
// (UTC arithmetic), so no time zone can move a day.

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

export interface CalendarMonth {
  year: number;
  /** 0–11. */
  month: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

function toIso(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;
  if (year < 1000 || year > 9999) return null;
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

function parts(iso: string): { year: number; month: number; day: number } {
  const [y, m, d] = iso.split('-').map(Number);
  return { year: y!, month: m! - 1, day: d! };
}

/** A typed date to ISO, or null: `2026-10-31`, `31/10/2026` (day first, as in the Gulf), `31 Oct 2026`. */
export function parseDateText(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return toIso(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return toIso(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  m = /^(\d{1,2})\s+([a-z]+)\.?,?\s+(\d{4})$/i.exec(t);
  if (m) {
    const month = MONTHS.findIndex((name) => m![2]!.toLowerCase().startsWith(name.toLowerCase()));
    return month < 0 ? null : toIso(Number(m[3]), month, Number(m[1]));
  }
  return null;
}

/** `2026-10-31` → `31 Oct 2026`. */
export function formatDateText(iso: string): string {
  const { year, month, day } = parts(iso);
  return `${day} ${MONTHS[month]} ${year}`;
}

/** `2026-10-31` → `Saturday 31 October 2026`, a day button's accessible name. */
export function formatDateLong(iso: string): string {
  const { year, month, day } = parts(iso);
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month, day)),
  );
  return `${weekday} ${day} ${MONTHS_LONG[month]} ${year}`;
}

export const monthTitle = ({ year, month }: CalendarMonth) => `${MONTHS_LONG[month]} ${year}`;

export function monthOf(iso: string): CalendarMonth {
  const { year, month } = parts(iso);
  return { year, month };
}

export function addDays(iso: string, days: number): string {
  const { year, month, day } = parts(iso);
  const d = new Date(Date.UTC(year, month, day + days));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The same day in another month, kept inside that month (31 Jan + 1 month → 28 Feb). */
export function addMonths(iso: string, months: number): string {
  const { year, month, day } = parts(iso);
  const first = new Date(Date.UTC(year, month + months, 1));
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toIso(y, m, Math.min(day, last))!;
}

/** Six Monday-first weeks covering the month, as ISO days (the leading and trailing ones belong to the
 *  months around it). */
export function monthGrid({ year, month }: CalendarMonth): string[][] {
  const first = toIso(year, month, 1)!;
  // getUTCDay: Sunday 0 … Saturday 6; Monday-first offset.
  const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const start = addDays(first, -offset);
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
}

/** Inside [min, max]; ISO strings compare in calendar order. */
export const inRange = (iso: string, min?: string, max?: string) =>
  (!min || iso >= min) && (!max || iso <= max);

/** Today in the browser's own calendar. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
