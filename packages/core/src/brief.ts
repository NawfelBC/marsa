import type { Weekday } from './enums';
import { currencyExponent, formatMoney } from './format';
import { addDays, localDateString, weekdayOf, zonedTime } from './time';

// The owner's morning brief (02 §3.5, D16, D25): the period it covers, and the fixed WhatsApp template
// filled with single-line variables. Numbers come from the metric functions; the AI only phrases the
// short decision titles, and a title may only carry digits found in its own facts (the number guard).

export interface BriefPeriod {
  start: Date;
  end: Date;
  /** "Yesterday", "Since Friday". */
  label: string;
}

const NAMES: Record<Weekday, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/**
 * D16: a brief covers everything since the previous brief's period ended, up to midnight today. With no
 * earlier brief it starts at the previous working day (Monday's first brief covers Friday to Sunday).
 * Never more than 7 days.
 */
export function briefPeriod(
  previousEnd: Date | null,
  now: Date,
  timeZone: string,
  workingDays: Weekday[],
): BriefPeriod {
  const today = localDateString(now, timeZone);
  const end = zonedTime(today, '00:00', timeZone);
  let startDay = addDays(today, -1);
  if (previousEnd) {
    startDay = localDateString(previousEnd, timeZone);
  } else {
    for (let i = 1; i <= 7; i++) {
      const d = addDays(today, -i);
      if (workingDays.includes(weekdayOf(d))) {
        startDay = d;
        break;
      }
    }
  }
  if (startDay < addDays(today, -7)) startDay = addDays(today, -7);
  if (startDay >= today) startDay = addDays(today, -1);
  const label = startDay === addDays(today, -1) ? 'Yesterday' : `Since ${NAMES[weekdayOf(startDay)]}`;
  return { start: zonedTime(startDay, '00:00', timeZone), end, label };
}

export interface BriefFigures {
  shipmentsMoved: number;
  delivered: number;
  quoteRequests: number;
  medianFirstReplySeconds: number | null;
  quotesWon: number;
  wonValueMinor: number;
  /** Documents and invoices checked. */
  checked: number;
  flaggedMinor: number;
  flaggedInvoices: number;
}

/** "12 min", "3 h 20 min", "—". */
export function replyTime(seconds: number | null): string {
  if (seconds === null) return '—';
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/**
 * A Meta template variable: one line, no tabs, never more than 4 spaces in a row, trimmed and capped.
 * Empty becomes "—" (Meta refuses empty variables).
 */
export function templateVariable(value: string, max = 60): string {
  const line = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
  // Cut at a space so a number is never cut in half ("AED 5,8…" would state a wrong amount).
  const head = line.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  const capped = line.length > max ? `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…` : line;
  return capped === '' ? '—' : capped;
}

const digitsOf = (s: string) =>
  (s.match(/\d[\d,.]*/g) ?? []).map((d) => d.replace(/[,.]$/, '').replace(/,/g, ''));

/** The number guard (02 §4.6): every number in the title appears in the decision's facts. */
export function titleIsGrounded(title: string, facts: string): boolean {
  const known = new Set(digitsOf(facts));
  return digitsOf(title).every((d) => known.has(d));
}

export interface BriefDecision {
  /** Plain facts from code, also the fallback title ("Q-1194 for Al Majid Trading, AED 5,816"). */
  facts: string;
  /** The AI's short title, if any. */
  title: string | null;
}

export interface BriefTemplate {
  /**
   * `marsa_morning_brief` (three decisions), `marsa_morning_brief_2` and `_1` (fewer: an approved template
   * has a fixed number of lines, D25), or `marsa_morning_brief_quiet` (nothing pending).
   */
  template:
    'marsa_morning_brief' | 'marsa_morning_brief_2' | 'marsa_morning_brief_1' | 'marsa_morning_brief_quiet';
  /** {{1}}…{{11}} then one per decision, in order. */
  params: string[];
}

/** Fills the fixed template (02 §3.5) from code's figures and the decision titles. */
export function briefTemplate(input: {
  salutation: string;
  period: BriefPeriod;
  figures: BriefFigures;
  decisions: BriefDecision[];
  currency: string;
}): BriefTemplate {
  const f = input.figures;
  const n = (v: number) => v.toLocaleString('en-US');
  // Whole currency units: a brief reads "AED 18,400", not "AED 18,399.60".
  const unit = 10 ** currencyExponent(input.currency);
  const money = (minor: number) => formatMoney(Math.round(minor / unit) * unit, input.currency);
  const params = [
    input.salutation,
    input.period.label,
    n(f.shipmentsMoved),
    n(f.delivered),
    n(f.quoteRequests),
    replyTime(f.medianFirstReplySeconds),
    n(f.quotesWon),
    money(f.wonValueMinor),
    n(f.checked),
    money(f.flaggedMinor),
    n(f.flaggedInvoices),
  ].map((p) => templateVariable(p));
  if (input.decisions.length === 0) return { template: 'marsa_morning_brief_quiet', params };
  const titles = input.decisions.slice(0, 3).map((d) => {
    const title = d.title && titleIsGrounded(d.title, d.facts) ? d.title : d.facts;
    return templateVariable(title);
  });
  const template =
    titles.length === 3
      ? 'marsa_morning_brief'
      : titles.length === 2
        ? 'marsa_morning_brief_2'
        : 'marsa_morning_brief_1';
  return { template, params: [...params, ...titles] };
}

/** The text the template renders (the in-app preview, the simulator, the email fallback). */
export function renderBrief(t: BriefTemplate): string {
  const p = (i: number) => t.params[i - 1] ?? '—';
  const lines = [
    `Good morning, ${p(1)}`,
    p(2),
    `· ${p(3)} shipments moved, ${p(4)} delivered`,
    `· ${p(5)} quote requests, median reply ${p(6)}`,
    `· ${p(7)} quotes won, ${p(8)} of business`,
    `· ${p(9)} documents and invoices checked`,
    `· ${p(10)} flagged on ${p(11)} supplier invoices`,
  ];
  if (t.template !== 'marsa_morning_brief_quiet') {
    lines.push('Needs a decision today', ...t.params.slice(11).map((title, i) => `${i + 1}. ${title}`));
  } else {
    lines.push('Nothing needs your decision today.');
  }
  return lines.join('\n');
}
