// Dates written for people inside text ("Thursday 29 October", "Tue 27 Oct", "27 October 2026"), which
// code puts in prompt inputs and the AI writes into drafts. For offline replay (D21) they are hashed
// relative to the demo anchor and, in a replayed answer, moved by the days between the anchors and
// written again in the same style.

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
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY = 86_400_000;

const WEEKDAY_WORD =
  '(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)';
const MONTH_WORD =
  '(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';
/** [weekday ][,] day month[ year] — the styles code and drafts use. */
const TEXT_DATE = new RegExp(`\\b(?:${WEEKDAY_WORD}(,?) )?(\\d{1,2}) ${MONTH_WORD}(?: (\\d{4}))?\\b`, 'g');
const BARE_WEEKDAY = /\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/g;

interface Found {
  date: Date;
  weekday: string | undefined;
  comma: string;
  month: string;
  year: string | undefined;
}

function monthIndex(word: string): number {
  return MONTHS.findIndex((m) => m.slice(0, 3) === word.slice(0, 3));
}

/** The date a match names; without a year, the one nearest to `near`. */
function resolve(day: string, month: string, year: string | undefined, near: Date): Date | null {
  const m = monthIndex(month);
  const d = Number(day);
  if (m < 0 || d < 1 || d > 31) return null;
  const at = (y: number) => new Date(Date.UTC(y, m, d));
  if (year) return at(Number(year));
  const y = near.getUTCFullYear();
  return [at(y - 1), at(y), at(y + 1)].sort(
    (a, b) => Math.abs(a.getTime() - near.getTime()) - Math.abs(b.getTime() - near.getTime()),
  )[0]!;
}

function each(text: string, near: Date, replace: (found: Found, original: string) => string): string {
  return text.replace(
    TEXT_DATE,
    (
      original,
      weekday: string | undefined,
      comma: string | undefined,
      day: string,
      month: string,
      year: string | undefined,
    ) => {
      const date = resolve(day, month, year, near);
      if (!date || date.getUTCDate() !== Number(day)) return original;
      return replace({ date, weekday, comma: comma ?? '', month, year }, original);
    },
  );
}

/** For hashing: text dates as days from the anchor, bare weekday names as one placeholder. */
export function normalizeTextDates(text: string, anchor: Date): string {
  const anchorDay = Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate());
  const relative = each(text, anchor, ({ date }) => {
    const days = Math.round((date.getTime() - anchorDay) / DAY);
    return `{{day${days >= 0 ? '+' : ''}${days}}}`;
  });
  return relative.replace(BARE_WEEKDAY, '{{weekday}}');
}

/** For a replayed answer: each text date moved by `days`, written in the style it had. */
export function shiftTextDates(text: string, days: number, near: Date): string {
  if (days === 0) return text;
  return each(text, near, ({ date, weekday, comma, month, year }) => {
    const moved = new Date(date.getTime() + days * DAY);
    const monthName = MONTHS[moved.getUTCMonth()]!;
    const monthOut = MONTHS.includes(month) ? monthName : monthName.slice(0, 3);
    const wd = WEEKDAYS[moved.getUTCDay()]!;
    const weekdayOut = weekday ? `${weekday.endsWith('day') ? wd : wd.slice(0, 3)}${comma} ` : '';
    return `${weekdayOut}${moved.getUTCDate()} ${monthOut}${year ? ` ${moved.getUTCFullYear()}` : ''}`;
  });
}

const NUMERIC_DATE = /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/;

/** The text names a calendar date itself ("30 November 2026", "27/10/2026"), not a relative day. */
export function hasExplicitDate(text: string): boolean {
  TEXT_DATE.lastIndex = 0;
  const found = TEXT_DATE.test(text) || NUMERIC_DATE.test(text);
  TEXT_DATE.lastIndex = 0;
  return found;
}
