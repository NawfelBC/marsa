import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { periodSlug, type BeforeAfterRow } from '@marsa/core/reports';
import { TASK_ACTIONS, type TaskAction } from '@marsa/core/rules';
import { addDays, isoWeek, localParts, weekdayOf } from '@marsa/core/time';

// What the Reports page shows (02 §2.12) from a stored report: the period in the URL, the headline
// figures, the bars per day, the crew ranking, the before-and-after rows and the narrative.

export type ReportKind = 'week' | 'month';

export { parsePeriod } from '@marsa/core/reports';
export { periodSlug };

export interface Narrative {
  headline: string;
  paragraphs: string[];
  highlights: string[];
}

export interface ReportView {
  label: string;
  tasks: string;
  hours: string;
  caught: string;
  bars: Array<{ label: string; value: string; percent: number; top: boolean }>;
  /** The top five, then "Others (n)" (`muted`). */
  crew: Array<{ name: string; value: string; percent: number; muted: boolean }>;
  table: BeforeAfterRow[];
  baselineText: string | null;
  narrative: { en: Narrative; ar: Narrative } | null;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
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

const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** "8 to 19 September", or "8 September to 2 October". */
export function rangeText(from: string, to: string): string {
  return from.slice(5, 7) === to.slice(5, 7)
    ? `${Number(from.slice(8, 10))} to ${dayMonth(to)}`
    : `${dayMonth(from)} to ${dayMonth(to)}`;
}

export function reportView(
  report: {
    periodKind: ReportKind;
    periodStart: string;
    periodEnd: string;
    metrics: Record<string, unknown>;
    narrative: Record<string, unknown> | null;
  },
  currency: string,
): ReportView {
  const m = report.metrics;
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  const perDay = Array.isArray(m.perDay) ? (m.perDay as Array<{ date: string; tasks: number }>) : [];
  // Every day of the period, with zero for days without tasks.
  const days: Array<{ date: string; tasks: number }> = [];
  for (let d = report.periodStart; d <= report.periodEnd; d = addDays(d, 1)) {
    days.push({ date: d, tasks: perDay.find((p) => p.date === d)?.tasks ?? 0 });
  }
  const max = Math.max(1, ...days.map((d) => d.tasks));
  const byCrew = Array.isArray(m.byCrew) ? (m.byCrew as Array<{ roleKey: CrewRoleKey; tasks: number }>) : [];
  const top = byCrew.slice(0, 5);
  const others = byCrew.slice(5);
  const crewMax = Math.max(1, ...byCrew.map((c) => c.tasks));
  const crew = [
    ...top.map((c) => ({
      name: CREW[c.roleKey]?.title ?? c.roleKey,
      value: formatNumber(c.tasks),
      percent: (c.tasks / crewMax) * 100,
      muted: false,
    })),
    ...(others.length
      ? [
          {
            name: `Others (${others.length})`,
            value: formatNumber(others.reduce((s, c) => s + c.tasks, 0)),
            percent: (others.reduce((s, c) => s + c.tasks, 0) / crewMax) * 100,
            muted: true,
          },
        ]
      : []),
  ];
  const from = typeof m.baselineFrom === 'string' ? m.baselineFrom : null;
  const to = typeof m.baselineTo === 'string' ? m.baselineTo : null;
  const narrative = report.narrative as { en?: Narrative; ar?: Narrative } | null;
  return {
    label: typeof m.label === 'string' ? m.label : report.periodStart,
    tasks: formatNumber(num(m.tasks)),
    hours: `~${formatNumber(num(m.hoursFreed))} h`,
    caught: formatMoney(num(m.errorsCaughtMinor), currency),
    bars: days.map((d) => ({
      label:
        report.periodKind === 'week'
          ? DAYS[['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(d.date))]!
          : String(Number(d.date.slice(8, 10))),
      value: formatNumber(d.tasks),
      percent: (d.tasks / max) * 100,
      top: d.tasks === max && d.tasks > 0,
    })),
    crew,
    table: Array.isArray(m.table) ? (m.table as BeforeAfterRow[]) : [],
    baselineText: from && to ? rangeText(from, to) : null,
    narrative: narrative?.en && narrative.ar ? { en: narrative.en, ar: narrative.ar } : null,
  };
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** "Not measured" for the stored "not measured": the table's words start a cell. */
export const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface EarlierReport {
  href: string;
  /** "Week 42 · 12 to 18 October", "September". */
  title: string;
  /** The phone's shorter pair: "Week 42" + "12 to 18 Oct", "September" + "Monthly". */
  short: string;
  shortMeta: string;
  /** "Weekly · written Monday 06:00", "Monthly · written 1 October". */
  meta: string;
}

/**
 * The other reports, weekly and monthly together, newest period first (design/screens/Reports "Earlier
 * reports"). "Written" is when the Chief of Staff composed it: the scheduled ones are sent then too, but one
 * written on demand is not, so the line never claims a send.
 */
export function earlierReports(
  reports: Array<{ periodKind: ReportKind; periodStart: string; periodEnd: string; createdAt: Date }>,
  current: { periodKind: ReportKind; periodStart: string },
  timeZone: string,
  limit = 6,
): EarlierReport[] {
  const year = current.periodStart.slice(0, 4);
  return reports
    .filter((r) => !(r.periodKind === current.periodKind && r.periodStart === current.periodStart))
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || a.periodKind.localeCompare(b.periodKind))
    .slice(0, limit)
    .map((r) => {
      const at = localParts(r.createdAt, timeZone);
      const atDate = `${at.year}-${String(at.month).padStart(2, '0')}-${String(at.day).padStart(2, '0')}`;
      if (r.periodKind === 'week') {
        const week = `Week ${isoWeek(r.periodStart).week}`;
        const weekday = WEEKDAYS[['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(weekdayOf(atDate))];
        const time = `${String(at.hour).padStart(2, '0')}:${String(at.minute).padStart(2, '0')}`;
        return {
          href: `/app/reports/${periodSlug('week', r.periodStart)}`,
          title: `${week} · ${rangeText(r.periodStart, r.periodEnd)}`,
          short: week,
          shortMeta: shortRange(r.periodStart, r.periodEnd),
          meta: `Weekly · written ${weekday} ${time}`,
        };
      }
      const month = MONTHS[Number(r.periodStart.slice(5, 7)) - 1]!;
      const title = r.periodStart.slice(0, 4) === year ? month : `${month} ${r.periodStart.slice(0, 4)}`;
      return {
        href: `/app/reports/${periodSlug('month', r.periodStart)}`,
        title,
        short: title,
        shortMeta: 'Monthly',
        meta: `Monthly · written ${at.day} ${MONTHS[at.month - 1]}`,
      };
    });
}

/** "12 to 18 Oct", "28 Sep to 4 Oct" (the phone's list). */
function shortRange(from: string, to: string): string {
  const mon = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1]!.slice(0, 3);
  return from.slice(5, 7) === to.slice(5, 7)
    ? `${Number(from.slice(8, 10))} to ${Number(to.slice(8, 10))} ${mon(to)}`
    : `${Number(from.slice(8, 10))} ${mon(from)} to ${Number(to.slice(8, 10))} ${mon(to)}`;
}

const TASK_LABELS: Record<TaskAction, string> = {
  'message.processed': 'Email linked to its shipment',
  'document.extracted': 'Document read',
  'document.checked': 'Documents cross-checked',
  'invoice.checked': 'Supplier invoice checked',
  'quote.drafted': 'Quote drafted',
  'chase.drafted': 'Chase drafted',
  'followup.drafted': 'Follow-up drafted',
  'rate_request.drafted': 'Rate request drafted',
  'rate_reply.parsed': 'Partner rate read',
  'whatsapp.answered': 'WhatsApp answered',
  'reminder.drafted': 'Payment reminder drafted',
  'brief.sent': 'Morning brief',
  'report.composed': 'Results report',
  'tender.priced': 'Tender priced',
  'knowledge.answered': 'Question answered',
  'margin.scanned': 'Margin checked',
  'checkin.drafted': 'Customer check-in drafted',
};

/** The minutes-per-task table behind "~N h, estimated" (02 §2.12 info tooltip), in the tenant's settings. */
export function minutesTable(minutesPerTask: Partial<Record<TaskAction, number>>): string[] {
  return TASK_ACTIONS.filter((a) => (minutesPerTask[a] ?? 0) > 0).map(
    (a) => `${TASK_LABELS[a]}: ${minutesPerTask[a]} min`,
  );
}
